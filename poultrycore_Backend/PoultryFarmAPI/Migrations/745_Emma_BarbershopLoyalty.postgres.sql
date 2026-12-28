-- 745 Emma: Barbershop loyalty / punch card tracking
-- Tracks visit count per customer per company. Auto-increments on completed walkins.
-- Configurable Nth-visit discount (e.g. every 10th haircut free).

CREATE TABLE IF NOT EXISTS genericbarbershoployalty (
  id              SERIAL PRIMARY KEY,
  farmid          TEXT NOT NULL,
  genericcustomerid INT NOT NULL,
  totalvisits     INT NOT NULL DEFAULT 0,
  lastvisitdate   DATE,
  rewardearned    BOOLEAN NOT NULL DEFAULT FALSE,
  rewardredeemed  BOOLEAN NOT NULL DEFAULT FALSE,
  createdat       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updatedat       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(farmid, genericcustomerid)
);

-- Loyalty settings per company
CREATE TABLE IF NOT EXISTS genericbarbershoployaltysettings (
  id              SERIAL PRIMARY KEY,
  farmid          TEXT NOT NULL UNIQUE,
  visitsforreward INT NOT NULL DEFAULT 10,
  rewardtype      TEXT NOT NULL DEFAULT 'FreeService',
  rewarddescription TEXT DEFAULT 'Free service after required visits',
  discountpercent DECIMAL DEFAULT 100,
  isactive        BOOLEAN NOT NULL DEFAULT TRUE,
  createdat       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Get or create loyalty record for a customer
CREATE OR REPLACE FUNCTION spbarbershop_loyalty_get(_f text, _cid int) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN
  INSERT INTO genericbarbershoployalty(farmid, genericcustomerid)
  VALUES(_f, _cid)
  ON CONFLICT(farmid, genericcustomerid) DO NOTHING;

  SELECT json_build_object(
    'id', l.id,
    'totalvisits', l.totalvisits,
    'lastvisitdate', l.lastvisitdate,
    'rewardearned', l.rewardearned,
    'rewardredeemed', l.rewardredeemed,
    'visitsforreward', COALESCE(s.visitsforreward, 10),
    'rewardtype', COALESCE(s.rewardtype, 'FreeService'),
    'rewarddescription', s.rewarddescription,
    'discountpercent', COALESCE(s.discountpercent, 100),
    'visitsremaining', COALESCE(s.visitsforreward, 10) - (l.totalvisits % COALESCE(s.visitsforreward, 10)),
    'loyaltyactive', COALESCE(s.isactive, FALSE)
  ) INTO _r
  FROM genericbarbershoployalty l
  LEFT JOIN genericbarbershoployaltysettings s ON s.farmid=l.farmid
  WHERE l.farmid=_f AND l.genericcustomerid=_cid;

  RETURN _r;
END; $$;

-- Increment visit count (called after a completed walkin sale)
CREATE OR REPLACE FUNCTION spbarbershop_loyalty_increment(_f text, _cid int) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _visits int; _threshold int; _earned boolean;
BEGIN
  INSERT INTO genericbarbershoployalty(farmid, genericcustomerid, totalvisits, lastvisitdate)
  VALUES(_f, _cid, 1, CURRENT_DATE)
  ON CONFLICT(farmid, genericcustomerid) DO UPDATE SET
    totalvisits = genericbarbershoployalty.totalvisits + 1,
    lastvisitdate = CURRENT_DATE,
    updatedat = now();

  SELECT l.totalvisits INTO _visits FROM genericbarbershoployalty l WHERE l.farmid=_f AND l.genericcustomerid=_cid;
  SELECT COALESCE(s.visitsforreward, 10) INTO _threshold FROM genericbarbershoployaltysettings s WHERE s.farmid=_f;
  IF _threshold IS NULL THEN _threshold := 10; END IF;

  _earned := (_visits % _threshold = 0);
  IF _earned THEN
    UPDATE genericbarbershoployalty SET rewardearned=TRUE, rewardredeemed=FALSE WHERE farmid=_f AND genericcustomerid=_cid;
  END IF;

  RETURN json_build_object('totalvisits', _visits, 'rewardearned', _earned, 'visitsremaining', _threshold - (_visits % _threshold));
END; $$;

-- Redeem reward
CREATE OR REPLACE FUNCTION spbarbershop_loyalty_redeem(_f text, _cid int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE genericbarbershoployalty SET rewardearned=FALSE, rewardredeemed=TRUE, updatedat=now() WHERE farmid=_f AND genericcustomerid=_cid;
END; $$;

-- Loyalty settings CRUD
CREATE OR REPLACE FUNCTION spbarbershop_loyalty_settings_get(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN (SELECT row_to_json(s) FROM genericbarbershoployaltysettings s WHERE s.farmid=_f); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_loyalty_settings_save(_f text, _d jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  INSERT INTO genericbarbershoployaltysettings(farmid, visitsforreward, rewardtype, rewarddescription, discountpercent, isactive)
  VALUES(_f, COALESCE((_d->>'visitsforreward')::int, 10), COALESCE(_d->>'rewardtype', 'FreeService'), _d->>'rewarddescription', COALESCE((_d->>'discountpercent')::decimal, 100), COALESCE((_d->>'isactive')::boolean, TRUE))
  ON CONFLICT(farmid) DO UPDATE SET
    visitsforreward=COALESCE((_d->>'visitsforreward')::int, genericbarbershoployaltysettings.visitsforreward),
    rewardtype=COALESCE(_d->>'rewardtype', genericbarbershoployaltysettings.rewardtype),
    rewarddescription=_d->>'rewarddescription',
    discountpercent=COALESCE((_d->>'discountpercent')::decimal, genericbarbershoployaltysettings.discountpercent),
    isactive=COALESCE((_d->>'isactive')::boolean, genericbarbershoployaltysettings.isactive)
  RETURNING id INTO _r;
  RETURN _r;
END; $$;

-- List all loyalty records for a company (for admin view)
CREATE OR REPLACE FUNCTION spbarbershop_loyalty_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT l.*, c.customername, c.phonenumber,
         COALESCE(s.visitsforreward, 10) as visitsforreward,
         COALESCE(s.visitsforreward, 10) - (l.totalvisits % COALESCE(s.visitsforreward, 10)) as visitsremaining
  FROM genericbarbershoployalty l
  JOIN genericcustomers c ON c.genericcustomerid=l.genericcustomerid AND c.farmid=l.farmid
  LEFT JOIN genericbarbershoployaltysettings s ON s.farmid=l.farmid
  WHERE l.farmid=_f
  ORDER BY l.totalvisits DESC
) r),'[]'::json); END; $$;
