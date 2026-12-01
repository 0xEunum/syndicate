import { Suspense } from "react";

import { ManagerView } from "@/components/manager/manager-view";

export default function ManagerPage() {
  return (
    <Suspense>
      <ManagerView />
    </Suspense>
  );
}
