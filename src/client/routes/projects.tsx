import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { sendJson, useProjects, type Project } from "../api";

/** Startseite: Navigationskarten je Projekt + Formular für neue Projekte. */
export function ProjectsPage() {
  const { t } = useTranslation();
  const { data: projects, isPending, error } = useProjects();
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const queryClient = useQueryClient();
  const createProject = useMutation({
    mutationFn: (body: { slug: string; name: string; description?: string }) =>
      sendJson<Project>("/api/projects", "POST", body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setSlug("");
      setName("");
      setDescription("");
    },
  });

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" sx={{ fontWeight: 700 }}>
          {t("projects.title")}
        </Typography>
        <Typography color="text.secondary">
          {t("projects.subtitle")}
        </Typography>
      </Box>

      {isPending && (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }} color="text.secondary">
          <CircularProgress size={18} /> {t("common.loading")}
        </Stack>
      )}
      {error && <Typography color="error">{String(error)}</Typography>}

      {projects?.length === 0 && (
        <Card variant="outlined" sx={{ borderStyle: "dashed" }}>
          <CardContent>
            <Typography color="text.secondary">
              {t("projects.empty")}
            </Typography>
          </CardContent>
        </Card>
      )}

      {projects && projects.length > 0 && (
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
            gap: 2,
          }}
        >
          {projects.map((p) => (
            <Card
              key={p.id}
              variant="outlined"
              sx={{
                transition: "border-color .15s, transform .15s",
                "&:hover": { borderColor: "primary.main", transform: "translateY(-2px)" },
              }}
            >
              <Link
                to="/projects/$slug"
                params={{ slug: p.slug }}
                style={{ textDecoration: "none", color: "inherit", display: "block" }}
              >
                <CardContent sx={{ display: "flex", gap: 2 }}>
                  {/* Icon-Kasten */}
                  <Box
                    sx={{
                      width: 48,
                      height: 48,
                      borderRadius: 2,
                      display: "grid",
                      placeItems: "center",
                      bgcolor: "action.hover",
                      color: "primary.main",
                      flexShrink: 0,
                    }}
                  >
                    <FolderOutlinedIcon />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                      {p.name}
                    </Typography>
                    <Chip
                      label={p.slug}
                      size="small"
                      variant="outlined"
                      sx={{ mt: 0.5, fontFamily: "monospace", fontSize: "0.75rem" }}
                    />
                    {p.description && (
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ mt: 1, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}
                      >
                        {p.description}
                      </Typography>
                    )}
                  </Box>
                </CardContent>
              </Link>
            </Card>
          ))}
        </Box>
      )}

      <Card variant="outlined">
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 1.5 }}>
            {t("projects.create.title")}
          </Typography>
          {createProject.isError && (
            <Typography color="error" sx={{ mb: 1 }}>
              {String(createProject.error)}
            </Typography>
          )}
          <Box
            component="form"
            onSubmit={(e) => {
              e.preventDefault();
              createProject.mutate({ slug, name, description: description || undefined });
            }}
            sx={{ display: "grid", gap: 1.5, maxWidth: 640 }}
          >
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <TextField
                label={t("projects.create.slug")}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={t("projects.create.slugPlaceholder")}
                slotProps={{ htmlInput: { pattern: "[a-z0-9]+(?:-[a-z0-9]+)*", minLength: 2, required: true } }}
                helperText={t("projects.create.slugHelper")}
                size="small"
                sx={{ flex: 1 }}
              />
              <TextField
                label={t("projects.create.name")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                size="small"
                sx={{ flex: 1 }}
              />
            </Stack>
            <TextField
              label={t("projects.create.description")}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              multiline
              minRows={2}
              size="small"
            />
            <Box>
              <Button
                type="submit"
                variant="contained"
                startIcon={<AddIcon />}
                disabled={createProject.isPending}
              >
                {createProject.isPending ? t("projects.create.pending") : t("projects.create.submit")}
              </Button>
            </Box>
          </Box>
        </CardContent>
      </Card>
    </Stack>
  );
}