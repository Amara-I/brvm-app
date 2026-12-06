import { notFound } from "next/navigation";
import SecondaryDividendsPage, { secondaryDividendsMetadata } from "@/components/ngx/pages/SecondaryDividendsPage";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";

export const dynamic = "force-dynamic";

export function generateMetadata({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "dividends");
  return market ? secondaryDividendsMetadata(market) : {};
}

export default function MarketDividendsPage({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "dividends");
  if (!market) notFound();
  return <SecondaryDividendsPage market={market} />;
}
