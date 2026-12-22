import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, ListItemText, ListItemIcon, Menu, MenuItem } from "@mui/material";
import LanguageIcon from "@mui/icons-material/Language";
import { LOCALES, setLanguage } from "./i18n";

/**
 * Sprach-Auswahl als Dropdown in der Topbar: Länder-Flagge + Code.
 * Die Auswahl wird in localStorage gespeichert (siehe i18n/index.ts).
 */
export function LanguageMenu() {
  const { i18n, t } = useTranslation();
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const current = LOCALES.find((l) => l.code === i18n.resolvedLanguage) ?? LOCALES[0]!;

  return (
    <>
      <Button
        color="inherit"
        size="small"
        startIcon={<LanguageIcon fontSize="small" />}
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-label={t("nav.language")}
        title={t("nav.languageHint")}
        sx={{ gap: 0.75, textTransform: "none", fontWeight: 600, color: "text.secondary", ml: 1 }}
      >
        <span aria-hidden>{current.flag}</span>
        {current.code.toUpperCase()}
      </Button>
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
        slotProps={{ paper: { sx: { minWidth: 160 } } }}
      >
        {LOCALES.map((l) => (
          <MenuItem
            key={l.code}
            selected={l.code === i18n.resolvedLanguage}
            onClick={() => {
              setLanguage(l.code);
              setAnchor(null);
            }}
          >
            <ListItemIcon sx={{ fontSize: "1.1rem" }} aria-hidden>
              {l.flag}
            </ListItemIcon>
            <ListItemText primary={l.label} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}