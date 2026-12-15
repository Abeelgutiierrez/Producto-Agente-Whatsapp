import { redirect } from "next/navigation";

/** El producto es el panel del negocio: la raíz lleva directamente a él. */
export default function Home() {
  redirect("/panel");
}
