import { notFound } from "next/navigation";
import SecondaryCompanyPage, { secondaryCompanyMetadata } from "@/components/ngx/pages/SecondaryCompanyPage";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";

export const dynamic = "force-dynamic";

type Params = { code: string; ticker: string };

export async function generateMetadata({ params }: { params: Params }) {
  const market = routableSecondaryMarket(params.code, "companySheet");
  return market ? secondaryCompanyMetadata(market, params.ticker) : {};
}

export default function MarketCompanyPage({ params }: { params: Params }) {
  const market = routableSecondaryMarket(params.code, "companySheet");
  if (!market) notFound();
  return <SecondaryCompanyPage market={market} ticker={params.ticker} />;
}
