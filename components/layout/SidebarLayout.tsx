"use client";

import { useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import HeaderNav from "@/components/nav/HeaderNav";
import HeaderSearch from "@/components/nav/HeaderSearch";
import MobileBottomNav from "@/components/nav/MobileBottomNav";
import ThemeToggle from "@/components/theme/ThemeToggle";
import LanguageSwitcher from "@/components/i18n/LanguageSwitcher";
import { useI18n } from "@/components/i18n/I18nProvider";
import NotificationBell from "@/components/notifications/NotificationBell";

import AccountMenu from "@/components/auth/AccountMenu";
import VerifyEmailBanner from "@/components/auth/VerifyEmailBanner";
import type { HeaderNavUser } from "@/components/nav/HeaderNav";
import type { NgxListedNavCategory } from "@/components/nav/NgxListedCategoryMenu";
import type { SectorGroup } from "@/lib/calc/market-summary-stats";
import type { HeaderSearchItem } from "@/components/nav/HeaderSearch";
import type { IndexSearchSource } from "@/lib/search/documents";
import { BRAND_NAME, BRAND_LOGO_SRC, BRAND_LOGO_WIDTH, BRAND_LOGO_HEIGHT } from "@/lib/theme/brand";
import styles from "@/components/AppHeader.module.css";

type Props = {
  children: React.ReactNode;
  sectorGroups: SectorGroup[];
  totalCompanies: number;
  searchCompanies: HeaderSearchItem[];
  searchIndices: IndexSearchSource[];
  user: HeaderNavUser | null;
  /** Sous-menu « Sociétés cotées » de chaque place secondaire (code place → catégories). */
  listedCategoriesByMarket?: Readonly<Record<string, NgxListedNavCategory[]>>;
};

export default function SidebarLayout({
  children,
  sectorGroups,
  totalCompanies,
  searchCompanies,
  searchIndices,
  user,
  listedCategoriesByMarket = {},
}: Props) {
  const pathname = usePathname();
  const { t } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const hideVerifyBanner =
    pathname === "/connexion" ||
    pathname === "/inscription" ||
    pathname === "/mot-de-passe-oublie" ||
    pathname === "/reinitialiser-mot-de-passe" ||
    pathname === "/verifier-email" ||
    pathname === "/deconnexion" ||
    pathname === "/profil";

  useEffect(() => {
    if (!mobileOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const navProps = {
    layout: "sidebar" as const,
    sectorGroups,
    totalCompanies,
    searchCompanies,
    user,
    listedCategoriesByMarket,
    onNavigate: () => setMobileOpen(false),
  };

  return (
    <div className={styles.shell}>
      {mobileOpen ? (
        <button
          type="button"
          className={styles.sidebarBackdrop}
          aria-label={t("chrome.menu.close")}
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      <div className={styles.logoWrap}>
        <Link
          href="/"
          className={styles.logoLink}
          aria-label={t("chrome.homeAria", { brand: BRAND_NAME })}
          onClick={() => setMobileOpen(false)}
        >
          <Image
            src={BRAND_LOGO_SRC}
            alt={BRAND_NAME}
            width={BRAND_LOGO_WIDTH}
            height={BRAND_LOGO_HEIGHT}
            className={styles.logoImage}
            priority
          />
        </Link>
      </div>

      <header className={styles.topBar}>
        <button
          type="button"
          className={styles.hamburger}
          aria-label={mobileOpen ? t("chrome.menu.close") : t("chrome.menu.open")}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((v) => !v)}
        >
          {mobileOpen ? "✕" : "☰"}
        </button>
        <Link href="/" className={styles.mobileLogo} aria-label={t("chrome.homeAria", { brand: BRAND_NAME })}>
          <Image
            src={BRAND_LOGO_SRC}
            alt={BRAND_NAME}
            width={BRAND_LOGO_WIDTH}
            height={BRAND_LOGO_HEIGHT}
            className={styles.logoImageTopbar}
          />
        </Link>

        <div className={styles.topActions}>
          <HeaderSearch companies={searchCompanies} indices={searchIndices} />
          <NotificationBell isAuthenticated={Boolean(user)} />
          <span className={styles.desktopLanguage}><LanguageSwitcher /></span>
          <ThemeToggle />
          {user ? (
            <AccountMenu user={user} />
          ) : (
            <>
              <Link href="/connexion" className={styles.authLink}>
                {t("chrome.auth.login")}
              </Link>
              <Link href="/inscription" className={`${styles.authLink} ${styles.authLinkPrimary}`}>
                {t("chrome.auth.register")}
              </Link>
            </>
          )}
        </div>
      </header>

      <aside className={`${styles.sidebar} ${mobileOpen ? styles.sidebarOpen : ""}`} data-app-sidebar>
        <div className={styles.mobileLang}>
          <LanguageSwitcher />
        </div>
        <div className={styles.navArea}>
          <HeaderNav {...navProps} />
        </div>
      </aside>

      <div className={styles.main} data-scroll-root>
        <div className={styles.mainInner}>
          <div className={styles.pageColumn}>
            {user && user.emailVerified === false && !hideVerifyBanner ? <VerifyEmailBanner /> : null}
            {children}
          </div>
        </div>
      </div>

      <MobileBottomNav menuOpen={mobileOpen} onToggleMenu={() => setMobileOpen((v) => !v)} />
    </div>
  );
}
