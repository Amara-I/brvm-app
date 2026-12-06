import { getCurrentUser } from "@/lib/auth/get-current-user";
import { isAdminRoleOrEmail } from "@/lib/auth/admin-emails";
import { getCompaniesNavIndex } from "@/lib/api/companies-nav-index";
import { getIndexSearchIndex } from "@/lib/api/index-search-index";
import { getListingSearchIndex } from "@/lib/api/listing-search-index";
import SidebarLayout from "@/components/layout/SidebarLayout";
import { loadNgxListedCompanies } from "@/lib/markets/ngx-listed-companies";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import { secondaryMarketCodes, type SecondaryMarketCode } from "@/lib/markets/secondary-market";
import type { NgxListedNavCategory } from "@/components/nav/NgxListedCategoryMenu";

/** Catégories « Sociétés cotées » des places secondaires servies (cache par place). */
async function loadListedCategoriesByMarket(): Promise<Record<string, NgxListedNavCategory[]>> {
  const markets = secondaryMarketCodes().filter(
    (code: SecondaryMarketCode) => MARKET_REGISTRY[code].routable && MARKET_REGISTRY[code].features.listedCompanies,
  );
  const lists = await Promise.all(markets.map((code) => loadNgxListedCompanies(code).catch(() => null)));
  return Object.fromEntries(
    markets.map((code, i) => [
      code,
      (lists[i]?.sectors ?? []).map((sector) => ({ slug: sector.slug, group: sector.group, count: sector.count })),
    ]),
  );
}

export default async function AppHeader({ children }: { children?: React.ReactNode }) {
  const [user, nav, searchIndex, searchIndices, listedCategoriesByMarket] = await Promise.all([
    getCurrentUser().catch(() => null),
    getCompaniesNavIndex(),
    getListingSearchIndex().catch(() => []),
    getIndexSearchIndex().catch(() => []),
    loadListedCategoriesByMarket().catch(() => ({})),
  ]);

  return (
    <SidebarLayout
      sectorGroups={nav.sectorGroups}
      totalCompanies={nav.companies.length}
      searchCompanies={searchIndex}
      searchIndices={searchIndices}
      listedCategoriesByMarket={listedCategoriesByMarket}
      user={
        user
          ? {
              name: user.name,
              email: user.email,
              isAdmin: isAdminRoleOrEmail(user),
              emailVerified: user.emailVerified === true,
            }
          : null
      }
    >
      {children}
    </SidebarLayout>
  );
}
