"use client";

import type React from "react";

import { useRouter, usePathname } from "next/navigation";
import { useAuth, type UserRole } from "@/context/auth-context";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import Image from "next/image";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Users,
  ClipboardList,
  CreditCard,
  Activity,
  Stethoscope,
  Syringe,
  FlaskRoundIcon as Flask,
  Pill,
  FileText,
  BarChart4,
  Home,
  Settings,
  SyringeIcon,
  X,
  Bed,
} from "lucide-react";

interface SidebarProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  collapsed: boolean;
}

interface NavItem {
  title: string;
  href: string;
  icon: React.ReactNode;
  roles: UserRole[];
}

export function Sidebar({ open, setOpen, collapsed }: SidebarProps) {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const navItems: NavItem[] = [
    {
      title: "Dashboard",
      href: "/dashboard",
      icon: <Home className="h-5 w-5" />,
      roles: [
        "super_admin",
        "manager",
        "registration",
        "cash_point",
        "vitals",
        "doctor",
        "injection_room",
        "lab",
        "pharmacist",
        "hmo_desk",
        "hmo_admin",
        "records_officer",
      ],
    },
    {
      title: "Patients List",
      href: "/patients/search",
      icon: <Users className="h-5 w-5" />,
      roles: [
        "super_admin",
        "manager",
        "registration",
        "cash_point",
        "vitals",
        "doctor",
        "injection_room",
        "lab",
        "pharmacist",
        "hmo_desk",
        "hmo_admin",
        "records_officer",
      ],
    },
    {
      title: "Patient Registration",
      href: "/patients/register",
      icon: <Users className="h-5 w-5" />,
      roles: ["super_admin", "manager", "registration", "hmo_desk"],
    },
    {
      title: "Appointments",
      href: "/appointments",
      icon: <ClipboardList className="h-5 w-5" />,
      roles: ["super_admin", "manager", "registration", "hmo_desk"],
    },
    {
      title: "Billing",
      href: "/billing",
      icon: <CreditCard className="h-5 w-5" />,
      roles: ["super_admin", "manager", "cash_point"],
    },
    {
      title: "Vitals",
      href: "/vitals",
      icon: <Activity className="h-5 w-5" />,
      roles: ["super_admin", "manager", "vitals"],
    },
    {
      title: "Doctor's Queue",
      href: "/doctor/queue",
      icon: <Stethoscope className="h-5 w-5" />,
      roles: ["super_admin", "manager", "doctor", "vitals"],
    },
    {
      title: "Injection Room",
      href: "/injection-room",
      icon: <Syringe className="h-5 w-5" />,
      roles: ["super_admin", "manager", "injection_room"],
    },
    {
      title: "Laboratory",
      href: "/laboratory",
      icon: <Flask className="h-5 w-5" />,
      roles: ["super_admin", "manager", "lab"],
    },
    {
      title: "Pharmacy",
      href: "/pharmacy",
      icon: <Pill className="h-5 w-5" />,
      roles: ["super_admin", "manager", "pharmacist"],
    },
    {
      title: "HMO Claims",
      href: "/hmo-desk",
      icon: <FileText className="h-5 w-5" />,
      roles: ["super_admin", "manager", "hmo_desk", "hmo_admin"],
    },
    {
      title: "HMO Pre-service Authorizations",
      href: "/hmo",
      icon: <FileText className="h-5 w-5" />,
      roles: ["super_admin", "manager", "hmo_desk"],
    },
    {
      title: "HMO Service Authorizations",
      href: "/hmo-desk/authorizations",
      icon: <FileText className="h-5 w-5" />,
      roles: ["super_admin", "manager", "hmo_desk"],
    },
    {
      title: "Reports",
      href: "/reports",
      icon: <BarChart4 className="h-5 w-5" />,
      roles: ["super_admin", "manager", "records_officer", "hmo_admin"],
    },
    {
      title: "Settings",
      href: "/settings",
      icon: <Settings className="h-5 w-5" />,
      roles: ["super_admin", "manager"],
    },
    {
      title: "Vaccinations",
      href: "/vaccinations",
      icon: <SyringeIcon className="h-5 w-5" />,
      roles: [
        "super_admin",
        "manager",
        "registration",
        "cash_point",
        "injection_room",
      ],
    },
    {
      title: "Inpatient",
      href: "/inpatient",
      icon: <Bed className="h-5 w-5" />,
      roles: [
        "super_admin",
        "manager",
        "registration",
        "injection_room",
        "doctor",
      ],
    },
  ];

  // Filter nav items based on user role
  const filteredNavItems = navItems.filter((item) => {
    if (!user) return false;
    return item.roles.includes(user.role);
  });

  return (
    <>
      {/* Mobile overlay */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 bg-card border-r border-border shadow-lg transform transition-all duration-200 ease-in-out lg:translate-x-0 lg:static lg:z-auto lg:flex-shrink-0 dark:bg-card",
          collapsed ? "lg:w-16" : "lg:w-64",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className={cn("flex items-center h-16 border-b border-border", collapsed ? "justify-center px-2 lg:px-0" : "justify-between px-4")}>
          <div className="flex items-center gap-2">
            <Image src="/icon.svg" width={32} height={32} alt="Hospital logo" />
            <h2 className={cn("text-xl font-bold text-primary", collapsed && "lg:hidden")}>HMS</h2>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setOpen(false)}
            className="lg:hidden"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <ScrollArea className={cn("", collapsed ? "h-[calc(100vh-4rem)]" : "h-[calc(100vh-7rem)]")}>
          <div className={cn("py-4", collapsed ? "px-2 lg:px-1" : "px-3")}>
            <nav className="space-y-1">
              <TooltipProvider delayDuration={150}>
              {filteredNavItems.map((item) => (
                <Tooltip key={item.href}>
                <TooltipTrigger asChild><Button
                  variant={pathname === item.href ? "secondary" : "ghost"}
                  className={cn(
                    "w-full justify-start whitespace-normal text-sm font-medium",
                    collapsed && "lg:justify-center lg:px-0",
                    pathname === item.href
                      ? "bg-secondary text-secondary-foreground"
                      : "text-foreground hover:text-foreground hover:bg-secondary/50",
                  )}
                  onClick={() => {
                    router.push(item.href);
                    if (open && window.innerWidth < 1024) {
                      setOpen(false);
                    }
                  }}
                >
                  {item.icon}
                  <span className={cn("ml-3 min-w-0 wrap-break-word text-left", collapsed && "lg:hidden")}>
                    {item.title}
                  </span>
                </Button></TooltipTrigger>
                {collapsed && <TooltipContent side="right" className="hidden lg:block">{item.title}</TooltipContent>}
                </Tooltip>
              ))}
              </TooltipProvider>
            </nav>
          </div>
        </ScrollArea>
        {user && <div className={cn("border-t border-border p-3 text-xs text-muted-foreground", collapsed && "lg:hidden")}><span className="rounded-full bg-muted px-2 py-1 capitalize">{user.role.replaceAll("_", " ")}</span></div>}
      </aside>
    </>
  );
}
