import { redirect } from "next/navigation"

// Driver returns now live on Deliveries (Returns tab).
export default function GenericDriverReturnsRedirect() {
  redirect("/generic-deliveries")
}
