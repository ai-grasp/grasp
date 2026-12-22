import { ThemeProvider, createTheme, CssBaseline } from "@mui/material";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { DevConsole } from "./devtools";
import { LanguageMenu } from "./LanguageMenu";
import { getRouter } from "./router";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

const router = getRouter();

/** Dunkles MUI-Theme, abgestimmt auf die bisherige CSS-Variablen-Palette. */
const theme = createTheme({
  palette: {
    mode: "dark",
    background: { default: "#0f1117", paper: "#181b24" },
    primary: { main: "#6ea8fe" },
    success: { main: "#4ade80" },
    error: { main: "#f87171" },
    text: { primary: "#e6e9f0", secondary: "#9aa3b5" },
    divider: "#2a2f3d",
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  },
});

export function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        {import.meta.env.DEV && <DevConsole router={router} />}
      </QueryClientProvider>
    </ThemeProvider>
  );
}