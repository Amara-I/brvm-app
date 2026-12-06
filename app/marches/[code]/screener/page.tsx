import { notFound } from "next/navigation";
import SecondaryScreenerPage, { secondaryScreenerMetadata } from "@/components/ngx/pages/SecondaryScreenerPage";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";

export const dynamic = "force-dynamic";

export function generateMetadata({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "screener");
  return market ? secondaryScreenerMetadata(market) : {};
}

export default function MarketScreenerPage({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "screener");
  if (!market) notFound();
  return <SecondaryScreenerPage market={market} />;
}
