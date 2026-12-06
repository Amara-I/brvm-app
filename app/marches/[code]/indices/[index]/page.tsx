import { notFound } from "next/navigation";
import SecondaryIndexDetailPage, { secondaryIndexDetailMetadata } from "@/components/ngx/pages/SecondaryIndexDetailPage";
import { getI18n } from "@/lib/i18n/get-i18n";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";

export const dynamic = "force-dynamic";

type Params = { code: string; index: string };

export async function generateMetadata({ params }: { params: Params }) {
  const market = routableSecondaryMarket(params.code, "indices");
  if (!market) return { title: getI18n().t("market.comingSoon.indicesFallbackTitle") };
  return secondaryIndexDetailMetadata(market, params.index);
}

export default function MarketIndexDetailPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams?: { vue?: string };
}) {
  const market = routableSecondaryMarket(params.code, "indices");
  if (!market) notFound();
  return <SecondaryIndexDetailPage market={market} code={params.index} detailed={searchParams?.vue === "graphe"} />;
}
