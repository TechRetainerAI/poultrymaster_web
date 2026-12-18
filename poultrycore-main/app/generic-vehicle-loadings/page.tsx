import { redirect } from "next/navigation"

// Vehicle loadings now live on Deliveries (load vehicle, record return, reconcile).
export default function GenericVehicleLoadingsRedirect() {
  redirect("/generic-deliveries")
}
