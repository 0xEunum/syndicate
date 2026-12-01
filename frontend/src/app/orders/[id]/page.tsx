import { Suspense } from "react";

import { OrderDetailView } from "@/components/orders/order-detail-view";

export default function OrderPage() {
  return (
    <Suspense>
      <OrderDetailView />
    </Suspense>
  );
}
