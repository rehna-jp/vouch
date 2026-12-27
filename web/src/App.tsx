import { useEffect, type MouseEvent } from "react";
import { Footer, Header, WalletBanner } from "./components/Layout";
import { useHashRoute, routeKey } from "./hooks/useHashRoute";
import { WalletProvider } from "./hooks/WalletProvider";
import { shortAddress } from "./lib/contract";
import type { Route } from "./lib/routes";
import { CreatePage } from "./pages/CreatePage";
import { DebtPage } from "./pages/DebtPage";
import { HistoryPage } from "./pages/HistoryPage";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";

function titleFor(route: Route): string {
  switch (route.name) {
    case "home":
      return "Vouch — a shared pay-later book on Stellar";
    case "create":
      return "Record a debt — Vouch";
    case "debt":
      return `Debt #${route.id} — Vouch`;
    case "history":
      return route.address
        ? `History ${shortAddress(route.address)} — Vouch`
        : "Check repayment history — Vouch";
    case "notFound":
      return "Page not found — Vouch";
  }
}

function pageFor(route: Route) {
  switch (route.name) {
    case "home":
      return <HomePage />;
    case "create":
      return <CreatePage />;
    case "debt":
      return <DebtPage rawId={route.id} />;
    case "history":
      return <HistoryPage address={route.address} />;
    case "notFound":
      return <NotFoundPage />;
  }
}

function Shell() {
  const route = useHashRoute();
  const key = routeKey(route);

  useEffect(() => {
    document.title = titleFor(route);
  }, [route]);

  // New route: jump to the top without smooth-scrolling through the old page.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    window.scrollTo(0, 0);
    root.style.scrollBehavior = previous;
  }, [key]);

  // Hash routing owns `location.hash`, so the skip link focuses `#main` by JS.
  const skipToMain = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const main = document.getElementById("main");
    if (!main) return;
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: "start" });
  };

  return (
    <div className="page">
      <a className="skip-link" href="#main" onClick={skipToMain}>
        Skip to content
      </a>
      <Header route={route} />
      <WalletBanner />
      <main id="main" tabIndex={-1}>
        {pageFor(route)}
      </main>
      <Footer />
    </div>
  );
}

export default function App() {
  return (
    <WalletProvider>
      <Shell />
    </WalletProvider>
  );
}
