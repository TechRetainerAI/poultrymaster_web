import { redirect } from "next/navigation"

// Driver return details are now on Deliveries → View details (per delivery run).
export default function GenericDriverReturnDetailRedirect() {
  redirect("/generic-deliveries")
}
