"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { importantPageName, type Permission } from "@blackbox/shared";
import { createActivityLog } from "@/lib/activity-logs-api";
import {
  LayoutDashboard,
  Users,
  MonitorSmartphone,
  Settings,
  LogOut,
  Menu,
  PanelLeftClose,
  BarChart3,
  Warehouse,
  ScrollText,
  Receipt,
  Wallet,
} from "lucide-react";
import { Button } from "@blackbox/ui/button";
import { Separator } from "@blackbox/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@blackbox/ui/sheet";
import { cn } from "@blackbox/ui/lib/utils";
import { useAuth } from "@/components/auth-provider";
import { BrandLogo } from "@/components/brand-logo";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { getCurrentTenant } from "@/lib/admin-api";

const NAV: {
  href: string;
  label: string;
  permission: Permission | null;
  icon: typeof LayoutDashboard;
}[] = [
  { href: "/app", label: "Dashboard", permission: null, icon: LayoutDashboard },
  { href: "/app/users", label: "Users", permission: "users.read", icon: Users },
  {
    href: "/app/devices",
    label: "Devices",
    permission: "devices.read",
    icon: MonitorSmartphone,
  },
  {
    href: "/app/warehouses",
    label: "Warehouses",
    permission: "warehouses.write",
    icon: Warehouse,
  },
  {
    href: "/app/inventory/reports",
    label: "Inventory report",
    permission: "inventory.access",
    icon: BarChart3,
  },
  {
    href: "/app/reports/taxes",
    label: "Tax report",
    permission: "tax.reports.read",
    icon: Receipt,
  },
  {
    href: "/app/vendors/payments",
    label: "Vendor payments",
    permission: "vendors.access",
    icon: Wallet,
  },
  {
    href: "/app/activity",
    label: "Activity log",
    permission: "activity.read",
    icon: ScrollText,
  },
  {
    href: "/app/settings",
    label: "Settings",
    permission: "tenant.settings.read",
    icon: Settings,
  },
];

function NavItems({
  items,
  pathname,
  onNavigate,
}: {
  items: typeof NAV;
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
      {items.map((item) => {
        const active =
          item.href === "/app"
            ? pathname === "/app"
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Button
            key={item.href}
            asChild
            variant="ghost"
            className={cn(
              "h-10 justify-start gap-2.5 rounded-xl px-3 font-medium text-muted-foreground hover:bg-accent hover:text-foreground",
              active &&
                "bg-accent text-primary hover:bg-accent hover:text-primary",
            )}
          >
            <Link href={item.href} onClick={onNavigate}>
              <Icon className="size-4 opacity-80" aria-hidden />
              {item.label}
            </Link>
          </Button>
        );
      })}
    </nav>
  );
}

function BrandMark() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <BrandLogo />
      <div className="min-w-0">
        <p className="font-display truncate text-base font-semibold tracking-tight">
          Blackbox
        </p>
        <p className="text-muted-foreground text-[11px] tracking-wide uppercase">
          Workspace admin
        </p>
      </div>
    </div>
  );
}

function UserFooter({
  fullName,
  email,
  loggingOut,
  onLogout,
}: {
  fullName: string;
  email: string;
  loggingOut: boolean;
  onLogout: () => void;
}) {
  return (
    <div className="space-y-3 px-1">
      <div className="px-2">
        <p className="truncate text-sm font-medium">{fullName}</p>
        <p className="text-muted-foreground truncate text-xs">{email}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="w-full justify-start gap-2"
        disabled={loggingOut}
        onClick={onLogout}
      >
        <LogOut className="size-3.5" aria-hidden />
        {loggingOut ? "Signing out…" : "Log out"}
      </Button>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, status, logout, hasPermission } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Activity log: "Ali opened the Users page" (important pages only, once per open).
  const lastLoggedPath = useRef<string | null>(null);
  useEffect(() => {
    const page = importantPageName(pathname);
    if (!page || !user || lastLoggedPath.current === pathname) return;
    lastLoggedPath.current = pathname;
    const actorName = user.fullName?.trim() || user.username;
    void createActivityLog({
      eventType: "page.viewed",
      actorUserId: user.id,
      summary: `${actorName} opened the ${page} page`,
      metadata: { path: pathname, app: "web" },
    }).catch(() => undefined);
  }, [pathname, user]);

  useEffect(() => {
    if (status === "anonymous") {
      router.replace("/");
    }
  }, [status, router]);

  useEffect(() => {
    if (status !== "authenticated" || !user) {
      return;
    }
    if (!hasPermission("tenant.settings.read")) {
      setOnboardingChecked(true);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const tenant = await getCurrentTenant();
        if (cancelled) return;
        if (!tenant.onboardingCompleted) {
          router.replace("/onboarding/business");
          return;
        }
        setOnboardingChecked(true);
      } catch {
        if (!cancelled) {
          setOnboardingChecked(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [status, user, hasPermission, router]);

  if (
    status === "loading" ||
    status === "anonymous" ||
    !user ||
    !onboardingChecked
  ) {
    return (
      <div className="bg-background flex min-h-screen items-center justify-center">
        <div className="text-muted-foreground flex flex-col items-center gap-3 text-sm">
          <div className="border-border border-t-primary size-8 animate-spin rounded-full border-2" />
          <p>Preparing workspace…</p>
        </div>
      </div>
    );
  }

  const items = NAV.filter((item) => {
    if (!item.permission) return true;
    return hasPermission(item.permission);
  });

  async function onLogout() {
    setLoggingOut(true);
    try {
      await logout();
      router.replace("/");
    } finally {
      setLoggingOut(false);
    }
  }

  const currentLabel =
    items.find((item) =>
      item.href === "/app"
        ? pathname === "/app"
        : pathname === item.href || pathname.startsWith(`${item.href}/`),
    )?.label ?? "Admin";

  return (
    <div className="bg-background flex min-h-screen">
      <aside className="border-sidebar-border bg-sidebar text-sidebar-foreground sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r px-3 py-4 md:flex">
        <div className="pb-5">
          <BrandMark />
        </div>
        <NavItems items={items} pathname={pathname} />
        <Separator className="my-3" />
        <UserFooter
          fullName={user.fullName}
          email={user.email}
          loggingOut={loggingOut}
          onLogout={() => setLogoutOpen(true)}
        />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-border/80 bg-background/80 supports-[backdrop-filter]:bg-background/70 sticky top-0 z-20 flex h-14 items-center gap-3 border-b px-4 backdrop-blur md:hidden">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" size="icon-sm" aria-label="Open menu">
                <Menu className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0">
              <SheetHeader className="border-b px-4 py-4 text-left">
                <SheetTitle className="sr-only">Navigation</SheetTitle>
                <BrandMark />
              </SheetHeader>
              <div className="flex h-[calc(100%-5rem)] flex-col px-3 py-4">
                <NavItems
                  items={items}
                  pathname={pathname}
                  onNavigate={() => setMobileOpen(false)}
                />
                <Separator className="my-3" />
                <UserFooter
                  fullName={user.fullName}
                  email={user.email}
                  loggingOut={loggingOut}
                  onLogout={() => setLogoutOpen(true)}
                />
              </div>
            </SheetContent>
          </Sheet>
          <div className="min-w-0 flex-1">
            <p className="font-display truncate text-sm font-semibold">
              Blackbox
            </p>
            <p className="text-muted-foreground truncate text-xs">
              {currentLabel}
            </p>
          </div>
          <PanelLeftClose className="text-muted-foreground size-4 opacity-40" aria-hidden />
        </header>

        <main className="flex-1 overflow-auto p-4 md:p-8">{children}</main>
      </div>

      <ConfirmDialog
        open={logoutOpen}
        onOpenChange={setLogoutOpen}
        title="Are you sure you want to logout?"
        description="Are you sure you want to logout?"
        confirmLabel="Yes"
        cancelLabel="Cancel"
        loading={loggingOut}
        onConfirm={onLogout}
      />
    </div>
  );
}
