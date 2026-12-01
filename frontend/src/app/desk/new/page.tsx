import type { Metadata } from "next";

import { OpenSyndicateView } from "@/components/desk/open-syndicate-view";

export const metadata: Metadata = { title: "Open a Syndicate" };

export default function OpenSyndicatePage() {
  return <OpenSyndicateView />;
}
