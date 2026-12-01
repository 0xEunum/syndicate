import { Suspense } from "react";

import { EditOrderPage } from "@/components/orders/order-form-page";

export default function Page() {
  return (
    <Suspense>
      <EditOrderPage />
    </Suspense>
  );
}
