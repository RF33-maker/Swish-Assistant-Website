import { useState } from "react";
import { Redirect, Route, Switch } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Analytics } from '@vercel/analytics/react';
import { useAnalyticsConsent } from "@/hooks/use-analytics-consent";
import { HelmetProvider } from "react-helmet-async";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import AppTabBar from "@/components/layout/AppTabBar";
import AppIntro, { shouldPlayIntro } from "@/components/AppIntro";
import AppAuthGate from "@/components/app/AppAuthGate";
import AppTour from "@/components/app/AppTour";
import { isNativeApp } from "@/lib/nativeApp";
import { ThemeProvider } from "@/components/ThemeProvider";
import NotFound from "@/pages/not-found";
import AuthPage from "@/pages/auth";
import LandingPage from "@/pages/landing-page";
import LeaguePage from "./pages/pages/league/[slug]";
import CompetitionPage from "./pages/pages/competition/[slug]";

import PlayerStatsPage from "./pages/pages/player/[id]";
import PlayersListPage from "./pages/players-list";
import PostLoginDashboard from "@/pages/post-login-dashboard";
import CoachesHub from "@/pages/CoachesHub";
import TeamProfile from "@/pages/TeamProfile";
import TeamsList from "@/pages/TeamsList";
import LeagueTeams from "@/pages/LeagueTeams";
import TeamLogoManager from "@/pages/TeamLogoManager";
import LeagueAdmin from "@/pages/LeagueAdmin";
import LeagueManagement from "@/pages/LeagueManagement";
import SocialToolsPage from "@/pages/social-tools";
import WidgetBuilder from "@/pages/widget-builder";
import NewsManager from "@/pages/NewsManager";
import NewsEditorPage from "@/pages/NewsEditorPage";
import NewsPreviewPage from "@/pages/NewsPreviewPage";
import NewsArticlePage from "@/pages/NewsArticlePage";
import NewsIndexPage from "@/pages/NewsIndexPage";
import BritishBasketballHistoryPage from "@/pages/BritishBasketballHistoryPage";
import MediaSpotlightPage from "@/pages/media/MediaSpotlightPage";
import PhotographersDirectoryPage from "@/pages/media/PhotographersDirectoryPage";
import PhotographerProfilePage from "@/pages/media/PhotographerProfilePage";
import PhotographerDashboardPage from "@/pages/media/PhotographerDashboardPage";
import MediaClaimPage from "@/pages/media/MediaClaimPage";
import MediaSpotlightAdminPage from "@/pages/admin/media-spotlight";
import SwishScorePage from "@/pages/SwishScorePage";
import WidgetPage from "@/pages/widgets/WidgetPage";
import EmbedGuide from "@/pages/embed-guide";
import GamePage from "@/pages/GamePage";
import ScoresPage from "@/pages/ScoresPage";
import PlaybookSharePage from "@/pages/PlaybookSharePage";
import { AuthProvider } from "./hooks/use-auth";
import { AdminRoute, ProtectedRoute, TeamRoute } from "./lib/protected-route";
import ResetPassword from "./pages/reset-password";
import AuthConfirm from "./pages/auth-confirm";
import SettingsPage from "@/pages/settings-page";
import ProfilePage from "./pages/profile-page";
import ImportPlayersPage from "@/pages/admin/import-players";
import UnconfirmedAccountsPage from "@/pages/admin/unconfirmed-accounts";
import PlayerClaimsAdminPage from "@/pages/admin/player-claims";
import ClaimProfilePage from "@/pages/claim-profile";
import PublicProfilePage from "@/pages/public-profile";
import EditMyProfilePage from "@/pages/edit-my-profile";
import PaymentPage from "@/pages/payment";
import ContactSalesPage from "@/pages/contact-sales";
import CoachAccessPage from "@/pages/coach-access";
import CoachAccessSuccessPage from "@/pages/coach-access-success";
import CoachAccessAdminPage from "@/pages/admin/coach-access";
import GameTimesAdminPage from "@/pages/admin/game-times";
import FeedCommentsAdminPage from "@/pages/admin/feed-comments";
import PrivacyPolicyPage from "@/pages/privacy";
import TermsOfServicePage from "@/pages/terms";
import CookiePolicyPage from "@/pages/cookies";
import { CookieBanner } from "@/components/CookieBanner";
import AskSwishPage from "@/pages/AskSwishPage";
import FeedPage from "@/pages/FeedPage";
import ExplorePage from "@/pages/ExplorePage";
import PickemPage from "@/pages/PickemPage";
import StatsPage from "@/pages/StatsPage";
import PreferencesPage from "@/pages/PreferencesPage";
import NotificationsPage from "@/pages/NotificationsPage";
import SwishPlusPage from "@/pages/SwishPlusPage";
import PrepPage from "@/pages/prep";
import PlayerScoutPage from "@/pages/player-scout";
import InboxPage, { InboxItemPage } from "@/pages/inbox";
import { AskSwishProvider } from "@/components/ask-swish/AskSwishProvider";
import AskSwishLauncher from "@/components/ask-swish/AskSwishLauncher";


// The old league-leaders pages now live in each league page's Leaders section.
function LeadersRedirect({ params }: { params: { slug: string } }) {
  return <Redirect to={`/competition/${params.slug}?section=leaders`} replace />;
}

// The old per-competition teams list is now the league page's Teams tab.
function TeamsSectionRedirect({ params }: { params: { slug: string } }) {
  return <Redirect to={`/competition/${params.slug}?section=teams`} replace />;
}

function Router() {
  return (
    <Switch>
      {/* Public */}
      <Route path="/" component={LandingPage} />
      <Route path="/auth" component={AuthPage} />
      {/* Unlisted, read-only team playbook (no sign-in, no API) */}
      <Route path="/playbook/share/:code" component={PlaybookSharePage} />
      {/* /league/:slug  = league brand page (series hub) */}
      <Route path="/league/:slug" component={CompetitionPage} />
      {/* /competition/:slug = individual season/tournament page */}
      <Route path="/competition/:slug" component={LeaguePage} />
      <Route path="/competition/:slug/player/:playerSlug" component={LeaguePage} />
      <Route path="/competition/:slug/teams" component={TeamsSectionRedirect} />
      <Route path="/competition/:slug/team-logos" component={TeamLogoManager} />
      <Route path="/competition-leaders/:slug" component={LeadersRedirect} />
      {/* Legacy /league-leaders redirect handled by keeping old route */}
      <Route path="/league-leaders/:slug" component={LeadersRedirect} />
      <Route path="/players" component={PlayersListPage} />
      <Route path="/player/:slug" component={PlayerStatsPage} />
      <Route path="/player/:slug/games/page/:page" component={PlayerStatsPage} />
      <Route path="/teams" component={TeamsList} />
      <Route path="/team/:teamName" component={TeamProfile} />
      <Route path="/competition/:competitionSlug/team/:teamName" component={TeamProfile} />
      {/* Direct game routes share the full recap and upcoming preview */}
      <Route path="/competition/:slug/game/:gameKey" component={LeaguePage} />
      <Route path="/league/:slug/game/:gameKey" component={LeaguePage} />
      {/* Legacy redirects: old /league/:slug season URLs → /competition/:slug */}
      <Route path="/league/:slug/player/:playerSlug" component={LeaguePage} />
      <Route path="/league/:slug/teams" component={TeamsSectionRedirect} />
      <Route path="/league/:slug/team-logos" component={TeamLogoManager} />
      <Route path="/league/:leagueSlug/team/:teamName" component={TeamProfile} />
      <Route path="/reset-password" component={ResetPassword} />
      <Route path="/auth/confirm" component={AuthConfirm} />
      <Route path="/privacy" component={PrivacyPolicyPage} />
      <Route path="/terms" component={TermsOfServicePage} />
      <Route path="/cookies" component={CookiePolicyPage} />
      <Route path="/contact-sales" component={ContactSalesPage} />
      <Route path="/coach-access" component={CoachAccessPage} />
      <Route path="/game/:gameKey" component={GamePage} />
      <Route path="/scores" component={ScoresPage} />
      <Route path="/ask" component={AskSwishPage} />
      <Route path="/stats" component={StatsPage} />
      <Route path="/widget/:type" component={WidgetPage} />
      <Route path="/embed" component={EmbedGuide} />
      <Route path="/feed" component={FeedPage} />
      <Route path="/explore" component={ExplorePage} />
      <Route path="/pickem" component={PickemPage} />
      <Route path="/preferences" component={PreferencesPage} />
      <Route path="/notifications" component={NotificationsPage} />
      <Route path="/plus" component={SwishPlusPage} />
      <Route path="/prep" component={PrepPage} />
      <Route path="/scout" component={PlayerScoutPage} />
      <Route path="/inbox" component={InboxPage} />
      <Route path="/inbox/:id" component={InboxItemPage} />
      <Route path="/news" component={NewsIndexPage} />
      <Route path="/british-basketball-history" component={BritishBasketballHistoryPage} />
      <Route path="/media" component={MediaSpotlightPage} />
      <Route path="/media/photographers" component={PhotographersDirectoryPage} />
      <Route path="/media/photographers/:slug" component={PhotographerProfilePage} />
      <Route path="/media/claim/:token" component={MediaClaimPage} />
      <Route path="/swish-score" component={SwishScorePage} />
      <Route path="/news/:slug" component={NewsArticlePage} />
      <Route path="/p/:slug" component={PublicProfilePage} />
      {/* Handles signed-out and unconfirmed visitors itself, so it can send them back here after sign-in. */}
      <Route path="/claim" component={ClaimProfilePage} />

      {/* Member routes — any authenticated user */}
      <ProtectedRoute path="/dashboard" component={PostLoginDashboard} />
      <TeamRoute path="/coaches-hub" component={CoachesHub} />
      <ProtectedRoute path="/profile" component={ProfilePage} />
      <ProtectedRoute path="/settings" component={SettingsPage} />
      <ProtectedRoute path="/payment" component={PaymentPage} />
      <ProtectedRoute path="/coach-access/success" component={CoachAccessSuccessPage} />
      <ProtectedRoute path="/my-profile/edit" component={EditMyProfilePage} />
      <ProtectedRoute path="/media/dashboard" component={PhotographerDashboardPage} />
      <AdminRoute path="/social-tools" component={SocialToolsPage} />
      <AdminRoute path="/api-widgets" component={WidgetBuilder} />

      {/* Admin-only routes — require app_metadata.role === "admin" */}
      <AdminRoute path="/league-management" component={LeagueManagement} />
      <AdminRoute path="/league-admin/:slug" component={LeagueAdmin} />
      <AdminRoute path="/teams/:slug" component={TeamsList} />
      <AdminRoute path="/league-teams/:slug" component={LeagueTeams} />
      <AdminRoute path="/team-logos/:slug" component={TeamLogoManager} />
      <AdminRoute path="/news-manager" component={NewsManager} />
      {/* :id is "new" for an article that hasn't been saved yet */}
      <AdminRoute path="/news-manager/edit/:id" component={NewsEditorPage} />
      <AdminRoute path="/news-manager/preview" component={NewsPreviewPage} />
      <AdminRoute path="/admin/import-players" component={ImportPlayersPage} />
      <AdminRoute path="/admin/unconfirmed-accounts" component={UnconfirmedAccountsPage} />
      <AdminRoute path="/admin/player-claims" component={PlayerClaimsAdminPage} />
      <AdminRoute path="/admin/media" component={MediaSpotlightAdminPage} />
      <AdminRoute path="/admin/coach-access" component={CoachAccessAdminPage} />
      <AdminRoute path="/admin/game-times" component={GameTimesAdminPage} />
      <AdminRoute path="/admin/feed-comments" component={FeedCommentsAdminPage} />

      {/* Fallback */}
      <Route component={NotFound} />
    </Switch>
  );
}

/**
 * Mounts Vercel Analytics only when the user has explicitly accepted analytics
 * cookies. This component must live inside the component tree so it can use
 * the useAnalyticsConsent hook reactively (re-renders when consent changes).
 */
function ConditionalAnalytics() {
  const hasConsent = useAnalyticsConsent();
  return hasConsent ? <Analytics /> : null;
}

function App() {
  // Decided once: the opening plays on the app's cold start only.
  const [intro] = useState(shouldPlayIntro);
  return (
    <ErrorBoundary>
      <HelmetProvider>
        <ThemeProvider>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <TooltipProvider>
                <AskSwishProvider>
                  <Toaster />
                  <Router />
                  {/* The app reaches Ask Swish from its tab bar instead. */}
                  {!isNativeApp && <AskSwishLauncher />}
                  {isNativeApp && <AppTabBar />}
                  {/* The app needs an account; the first sign-in gets a short tour of Home. */}
                  {isNativeApp && <AppAuthGate />}
                  {isNativeApp && <AppTour />}
                  {intro && <AppIntro />}
                  <ConditionalAnalytics />
                  {/* The app sets essential storage only, so it has nothing to ask. */}
                  {!isNativeApp && <CookieBanner />}
                </AskSwishProvider>
              </TooltipProvider>
            </AuthProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </HelmetProvider>
    </ErrorBoundary>
  );
}

export default App;
