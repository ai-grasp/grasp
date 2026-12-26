import { createRootRoute, createRoute, createRouter, Outlet, Link, redirect, useRouterState } from "@tanstack/react-router";
import { AppBar, Toolbar, Typography, Box, Button } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import MonitorHeartOutlinedIcon from "@mui/icons-material/MonitorHeartOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import SmartToyOutlinedIcon from "@mui/icons-material/SmartToyOutlined";
import { AgentsPage } from "./routes/agents";
import { AboutPage } from "./routes/about";
import { ProjectsPage } from "./routes/projects";
import { ProjectDetailPage } from "./routes/project-detail";
import { SystemPage } from "./routes/system";
import { NotFoundPage } from "./routes/not-found";
import graspIcon from "./grasp-icon.svg";
import { useTranslation } from "react-i18next";
import { LanguageMenu } from "./LanguageMenu";

const rootRoute = createRootRoute({
  component: RootComponent,
});

function RootComponent() {
  const { t } = useTranslation();
  return (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <AppBar position="fixed" color="default" elevation={0} sx={{ borderBottom: 1, borderColor: "divider" }}>
        <Toolbar>
          <Typography
            component={Link}
            to="/"
            variant="h6"
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1.25,
              fontWeight: 700,
              textDecoration: "none",
              color: "text.primary",
              mr: 4,
            }}
          >
            {/* Dekorativ: der Name steht direkt daneben */}
            <Box component="img" src={graspIcon} alt="" sx={{ width: 36, height: 36 }} />
            Grasp
          </Typography>
          <Box sx={{ display: "flex", gap: 1 }}>
            <NavLink to="/projects" icon={<FolderOutlinedIcon fontSize="small" />}>
              {t("nav.projects")}
            </NavLink>
            <NavLink to="/agents" icon={<SmartToyOutlinedIcon fontSize="small" />}>
              {t("nav.agents")}
            </NavLink>
            <NavLink to="/about" icon={<InfoOutlinedIcon fontSize="small" />}>
              {t("nav.about")}
            </NavLink>
            <NavLink to="/system" icon={<MonitorHeartOutlinedIcon fontSize="small" />}>
              {t("nav.system")}
            </NavLink>
          </Box>
          {/* Sprachauswahl ganz rechts */}
          <Box sx={{ ml: "auto", display: "flex", alignItems: "center" }}>
            <LanguageMenu />
          </Box>
        </Toolbar>
      </AppBar>
      {/* Toolbar-Höhe (~64px) ausgleichen, damit der feste Header den
          Inhalt nicht verdeckt. */}
      <Toolbar variant="dense" sx={{ minHeight: 56 }} />
      <Box component="main" sx={{ flex: 1, maxWidth: 900, width: "100%", mx: "auto", p: 3 }}>
        <Outlet />
      </Box>
    </Box>
  );
}

/**
 * Topbar-Link mit Icon. Aktiv, wenn der Zielpfad (oder, bei
 * `/projects`, auch die Startseite `/`) gematcht wird.
 */
function NavLink({
  to,
  icon,
  children,
}: {
  to: "/projects" | "/agents" | "/about" | "/system";
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = to === "/projects" ? pathname.startsWith("/projects") : pathname === to || pathname.startsWith(`${to}/`);

  return (
    <Button
      component={Link}
      to={to}
      color="inherit"
      startIcon={icon}
      sx={{
        gap: 0.75,
        textTransform: "none",
        fontWeight: active ? 700 : 500,
        color: active ? "primary.main" : "text.secondary",
        "&:hover": { color: "primary.main" },
      }}
    >
      {children}
    </Button>
  );
}

/**
 * Projektübersicht. Bewusst als Unterpfad von /projects und nicht als
 * "/"-Index: Der Splat "*" matcht sonst auch /projects (TanStack
 * rankt statische Segmente gegen den Splat), und /projects würde die
 * 404-Seite zeigen. "/" bleibt ein Redirect auf /projects.
 */
const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects",
  component: ProjectsPage,
});

/** Startseite leitet auf die Projektübersicht. */
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/projects" });
  },
});

export const projectDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects/$slug",
  component: ProjectDetailPage,
  // Unbekannter Slug (Projekte gelöscht / Tippfehler): API 404 → 404-Seite.
  notFoundComponent: NotFoundPage,
});

const agentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/agents",
  component: AgentsPage,
});

const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/about",
  component: AboutPage,
});

const systemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/system",
  component: SystemPage,
});

/** Fängt alle Pfade ab, die kein Router kennt (z.B. /irgendwas). */
const notFoundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "*",
  component: NotFoundPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  projectsRoute,
  projectDetailRoute,
  agentsRoute,
  aboutRoute,
  systemRoute,
  notFoundRoute,
]);

let router: ReturnType<typeof createRouter> | undefined;

export function getRouter() {
  router ??= createRouter({
    routeTree,
    // Für Routen ohne eigenen notFoundComponent (Global-Fallback).
    defaultNotFoundComponent: NotFoundPage,
  });
  return router;
}

export type AppRouter = typeof router extends undefined ? never : NonNullable<typeof router>;

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}