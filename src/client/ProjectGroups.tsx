import { Autocomplete, Box, Button, Card, CardContent, Chip, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeleteGroup, useProjectGroups, useSaveGroup, type ProjectGroup } from "./api";

const EMPTY = { name: "", members: [] as string[] };

/** Eigene Nutzergruppen eines Projekts für die Workflow-Regeln. */
export function ProjectGroups({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const { data: groups, error } = useProjectGroups(slug);
  const save = useSaveGroup(slug);
  const remove = useDeleteGroup(slug);
  // Ein Formular für beides: mit id wird geändert, ohne angelegt.
  const [draft, setDraft] = useState<{ id?: number; name: string; members: string[] }>(EMPTY);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const edit = ({ id, name, members }: ProjectGroup) => {
    save.reset();
    setDraft({ id, name, members });
  };

  return (
    <Stack spacing={2}>
      {error && <Typography color="error">{error.message}</Typography>}
      {remove.error && <Typography color="error">{remove.error.message}</Typography>}
      {groups?.length === 0 && <Typography color="text.secondary">{t("groups.empty")}</Typography>}
      {groups?.map((group) => (
        <Card key={group.id} variant="outlined">
          <CardContent>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography sx={{ fontWeight: 700, flex: 1 }}>{group.name}</Typography>
              <Button size="small" onClick={() => edit(group)}>
                {t("groups.edit")}
              </Button>
              <Button
                size="small"
                color="error"
                variant={confirmDelete === group.id ? "contained" : "text"}
                disabled={remove.isPending}
                onClick={() => {
                  if (confirmDelete !== group.id) return setConfirmDelete(group.id);
                  remove.mutate(group.id, {
                    onSuccess: () => setDraft((d) => (d.id === group.id ? EMPTY : d)),
                  });
                }}
              >
                {t(confirmDelete === group.id ? "groups.confirmDelete" : "groups.delete")}
              </Button>
            </Stack>
            <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: "wrap", mt: 1 }}>
              {group.members.map((member) => (
                <Chip key={member} size="small" variant="outlined" label={member} />
              ))}
            </Stack>
          </CardContent>
        </Card>
      ))}

      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(draft, { onSuccess: () => setDraft(EMPTY) });
        }}
        sx={{ display: "grid", gap: 2 }}
      >
        <Typography sx={{ fontWeight: 700 }}>{t(draft.id ? "groups.editTitle" : "groups.create")}</Typography>
        {save.error && <Typography color="error">{save.error.message}</Typography>}
        <TextField
          label={t("groups.name")}
          placeholder="Core-Team"
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          required
          size="small"
        />
        <Autocomplete
          multiple
          freeSolo
          // Auch ohne Enter übernehmen, wenn das Feld verlassen wird.
          autoSelect
          size="small"
          options={[] as string[]}
          value={draft.members}
          onChange={(_, members) => setDraft((d) => ({ ...d, members }))}
          renderInput={(params) => <TextField {...params} label={t("groups.members")} />}
        />
        <Stack direction="row" spacing={1}>
          <Button type="submit" variant="contained" disabled={!draft.name.trim() || save.isPending}>
            {t("common.save")}
          </Button>
          {draft.id && <Button onClick={() => setDraft(EMPTY)}>{t("common.cancel")}</Button>}
        </Stack>
      </Box>
    </Stack>
  );
}
