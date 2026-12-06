import { notFound } from "next/navigation";
import SecondaryListedCompaniesPage, { secondaryListedMetadata } from "@/components/ngx/pages/SecondaryListedCompaniesPage";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";

export const dynamic = "force-dynamic";

export function generateMetadata({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "listedCompanies");
  return market ? secondaryListedMetadata(market) : {};
}

export default function MarketListedCompaniesPage({
  params,
  searchParams,
}: {
  params: { code: string };
  searchParams?: { secteur?: string };
}) {
  const market = routableSecondaryMarket(params.code, "listedCompanies");
  if (!market) notFound();
  return <SecondaryListedCompaniesPage market={market} searchParams={searchParams} />;
}
