// The "Set up your software company" steps on the Overview. Nothing is stored: a step is done when the
// records it asks for exist, so work done from any page ticks it.

export interface SetupFacts {
  settingsSaved: boolean
  products: { plans: number }[]
  staff: number
  clients: number
  agreementStages: string[]
  tasks: number
  tickets: number
}

export interface SetupStep { key: string; title: string; hint: string; href: string; done: boolean }

export function setupSteps(f: SetupFacts): SetupStep[] {
  return [
    { key: "settings", title: "Save your software settings", hint: "Working hours, and how fast you promise to answer customers.", href: "/generic-software/settings", done: f.settingsSaved },
    { key: "product", title: "Add the software you sell", hint: "Its name, type and current version.", href: "/generic-software/products", done: f.products.length > 0 },
    { key: "plan", title: "Say what each plan includes", hint: "Open the product and choose the features and limits of a plan.", href: "/generic-software/products", done: f.products.some((p) => p.plans > 0) },
    { key: "team", title: "Add your team", hint: "The people who answer tickets and build the software.", href: "/generic-staff", done: f.staff > 0 },
    { key: "client", title: "Add your first customer", hint: "Someone who came to you, or a lead who bought.", href: "/generic-customers", done: f.clients > 0 },
    { key: "agreement", title: "Get an agreement signed", hint: "Write it from a template, send it, then record the signature. Their licence key is made then.", href: "/generic-software/agreements", done: f.agreementStages.some((s) => ["Signed", "Active", "Ended"].includes(s)) },
    { key: "task", title: "Give out the first task", hint: "What has to be built or fixed, who does it, and by when.", href: "/generic-software/board", done: f.tasks > 0 },
    { key: "ticket", title: "Open your first support ticket", hint: "When a customer calls or writes, start here.", href: "/generic-software", done: f.tickets > 0 },
  ]
}
