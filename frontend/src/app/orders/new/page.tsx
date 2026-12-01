import type { Metadata } from "next";

import { NewOrderPage } from "@/components/orders/order-form-page";

export const metadata: Metadata = { title: "Post an order" };

export default function Page() {
  return <NewOrderPage />;
}
