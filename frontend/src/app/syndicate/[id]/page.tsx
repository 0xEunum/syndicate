import { Suspense } from "react";

import { SyndicateView } from "@/components/syndicate/syndicate-view";

export default function SyndicatePage() {
  return (
    <Suspense>
      <SyndicateView />
    </Suspense>
  );
}
