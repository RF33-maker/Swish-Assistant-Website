/**
 * Settings page — redirects to the unified Account Centre (/profile).
 *
 * The account centre consolidates profile editing, password management,
 * consent preferences, data export, and deletion into one place.
 */
import { useEffect } from "react";
import { useLocation } from "wouter";
import { SwishLoader } from "@/components/ui/swish-loader";

export default function SettingsPage() {
  const [, navigate] = useLocation();

  useEffect(() => {
    navigate("/profile", { replace: true });
  }, [navigate]);

  return (
    <div className="sa-pro flex items-center justify-center min-h-screen">
      <SwishLoader size="lg" label="Loading settings" />
    </div>
  );
}
