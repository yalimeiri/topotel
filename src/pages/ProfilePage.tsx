import { useState, useEffect, useCallback, useMemo } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Avatar from "@mui/material/Avatar";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Chip from "@mui/material/Chip";
import TextField from "@mui/material/TextField";
import Checkbox from "@mui/material/Checkbox";
import Switch from "@mui/material/Switch";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogActions from "@mui/material/DialogActions";
import Toolbar from "@mui/material/Toolbar";
import CircularProgress from "@mui/material/CircularProgress";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import GoogleIcon from "@mui/icons-material/Google";
import EmailIcon from "@mui/icons-material/Email";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import AddIcon from "@mui/icons-material/Add";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import MapIcon from "@mui/icons-material/Map";
import TableChartIcon from "@mui/icons-material/TableChart";
import BookmarkIcon from "@mui/icons-material/Bookmark";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useNavigate } from "react-router-dom";
import TopBar from "../components/layout/TopBar";
import SegmentedControl from "../components/ui/SegmentedControl";
import { useTranslation, type Lang } from "../i18n";
import { useAuth } from "../contexts/AuthContext";
import { apiFetch } from "../lib/apiClient";
import { EXCEL_COLUMNS, DEFAULT_COLUMN_KEYS, type ExcelColumnDef } from "../../shared/excelColumns.js";
import { radius } from "../theme";

interface SavedPlan {
  planNumber: string;
  planName: string | null;
  city: string | null;
  savedAt: string;
}

interface ExcelTemplate {
  id: string;
  name: string;
  columns: string[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

// ─── Sortable Column Item ─────────────────────────────────────────────────────

function SortableColumnItem({ col, lang, onRemove }: { col: ExcelColumnDef; lang: string; onRemove: (key: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: col.key });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <ListItem
      ref={setNodeRef}
      style={style}
      sx={{
        bgcolor: "background.paper",
        borderRadius: 1,
        mb: 0.5,
        border: "1px solid",
        borderColor: "divider",
        display: "flex",
        flexDirection: "row-reverse",
        justifyContent: "space-between",
      }}
    >
      <ListItemText
        primary={lang === "he" ? col.header : col.headerEn}
        primaryTypographyProps={{ variant: "body2", textAlign: lang === "he" ? "right" : "left" }}
        sx={{ flex: 1 }}
      />
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
        <IconButton size="small" sx={{ cursor: "grab", touchAction: "none" }} {...attributes} {...listeners}>
          <DragIndicatorIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" onClick={() => onRemove(col.key)}>
          <DeleteIcon fontSize="small" />
        </IconButton>
      </Box>
    </ListItem>
  );
}

// ─── Template Builder ─────────────────────────────────────────────────────────

function TemplateBuilder({
  initial,
  onSave,
  onCancel,
}: {
  initial?: ExcelTemplate;
  onSave: (data: { name: string; columns: string[]; isDefault: boolean }) => void;
  onCancel: () => void;
}) {
  const { t, lang } = useTranslation();
  const [name, setName] = useState(initial?.name ?? "");
  const [selectedKeys, setSelectedKeys] = useState<string[]>(initial?.columns ?? [...DEFAULT_COLUMN_KEYS]);
  const [isDefault, setIsDefault] = useState(initial?.isDefault ?? false);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const availableColumns = useMemo(
    () => EXCEL_COLUMNS.filter((c) => !selectedKeys.includes(c.key)),
    [selectedKeys],
  );

  const selectedColumns = useMemo(
    () => selectedKeys.map((k) => EXCEL_COLUMNS.find((c) => c.key === k)!).filter(Boolean),
    [selectedKeys],
  );

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setSelectedKeys((prev) => {
        const oldIndex = prev.indexOf(String(active.id));
        const newIndex = prev.indexOf(String(over.id));
        return arrayMove(prev, oldIndex, newIndex);
      });
    }
  }, []);

  const addColumn = useCallback((key: string) => {
    setSelectedKeys((prev) => [...prev, key]);
  }, []);

  const removeColumn = useCallback((key: string) => {
    setSelectedKeys((prev) => prev.filter((k) => k !== key));
  }, []);

  return (
    <Card variant="outlined" sx={{ mt: 2 }}>
      <CardContent sx={{ direction: lang === "he" ? "rtl" : "ltr" }}>
        <TextField
          placeholder={t("profile.templateName")}
          value={name}
          onChange={(e) => setName(e.target.value)}
          size="small"
          fullWidth
          sx={{ mb: 2 }}
          inputProps={{ dir: lang === "he" ? "rtl" : "ltr" }}
        />

        <Box sx={{ display: "flex", alignItems: "center", mb: 2 }}>
          <Switch checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} size="small" />
          <Typography variant="body2">{t("profile.setDefault")}</Typography>
        </Box>

        <Box sx={{ display: "flex", gap: 2, flexDirection: { xs: "column", md: "row" } }}>
          {/* Selected columns (drag-to-reorder) — on the right in RTL */}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
              {t("profile.selectedColumns")} ({selectedKeys.length})
            </Typography>
            <Box
              sx={{
                maxHeight: 320,
                overflow: "auto",
                border: "1px solid",
                borderColor: "divider",
                borderRadius: 1,
                p: 1,
              }}
            >
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={selectedKeys} strategy={verticalListSortingStrategy}>
                  {selectedColumns.map((col) => (
                    <SortableColumnItem key={col.key} col={col} lang={lang} onRemove={removeColumn} />
                  ))}
                </SortableContext>
              </DndContext>
            </Box>
          </Box>

          {/* Available columns — on the left in RTL */}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
              {t("profile.availableColumns")}
            </Typography>
            <Box
              sx={{
                maxHeight: 320,
                overflow: "auto",
                border: "1px solid",
                borderColor: "divider",
                borderRadius: 1,
                p: 1,
              }}
            >
              {availableColumns.length === 0 ? (
                <Typography variant="caption" color="text.secondary" sx={{ p: 1 }}>
                  {t("profile.allColumnsSelected")}
                </Typography>
              ) : (
                availableColumns.map((col) => (
                  <ListItem
                    key={col.key}
                    sx={{
                      bgcolor: "background.paper",
                      borderRadius: 1,
                      mb: 0.5,
                      border: "1px solid",
                      borderColor: "divider",
                      cursor: "pointer",
                      "&:hover": { bgcolor: "action.hover" },
                    }}
                    onClick={() => addColumn(col.key)}
                  >
                    <Checkbox size="small" checked={false} sx={{ p: 0, me: 1 }} />
                    <ListItemText
                      primary={lang === "he" ? col.header : col.headerEn}
                      primaryTypographyProps={{ variant: "body2" }}
                    />
                  </ListItem>
                ))
              )}
            </Box>
          </Box>
        </Box>

        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, mt: 2 }}>
          <Button variant="outlined" size="small" onClick={onCancel}>
            {t("profile.cancel")}
          </Button>
          <Button
            variant="contained"
            size="small"
            disabled={!name.trim() || selectedKeys.length === 0}
            onClick={() => onSave({ name: name.trim(), columns: selectedKeys, isDefault })}
          >
            {t("profile.save")}
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}

// ─── Profile Page ─────────────────────────────────────────────────────────────

export default function ProfilePage() {
  const { t, lang, setLang } = useTranslation();
  const { user, photoURL } = useAuth();
  const navigate = useNavigate();

  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([]);
  const [templates, setTemplates] = useState<ExcelTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [builderMode, setBuilderMode] = useState<"create" | "edit" | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<ExcelTemplate | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [plansRes, templatesRes] = await Promise.all([
          apiFetch("/api/user/saved-plans"),
          apiFetch("/api/user/templates"),
        ]);
        if (cancelled) return;
        if (plansRes.ok) setSavedPlans(await plansRes.json());
        if (templatesRes.ok) setTemplates(await templatesRes.json());
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  const handleRemovePlan = useCallback(async (planNumber: string) => {
    const res = await apiFetch(`/api/user/saved-plans/${encodeURIComponent(planNumber)}`, { method: "DELETE" });
    if (res.ok) setSavedPlans(await res.json());
  }, []);

  const handleSaveTemplate = useCallback(async (data: { name: string; columns: string[]; isDefault: boolean }) => {
    if (editingTemplate) {
      const res = await apiFetch(`/api/user/templates/${editingTemplate.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        const updated = await res.json();
        setTemplates((prev) =>
          prev.map((t) => {
            if (t.id === updated.id) return updated;
            if (data.isDefault && t.id !== updated.id) return { ...t, isDefault: false };
            return t;
          }),
        );
      }
    } else {
      const res = await apiFetch("/api/user/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        const created = await res.json();
        setTemplates((prev) => {
          let list = [...prev, created];
          if (data.isDefault) list = list.map((t) => t.id === created.id ? t : { ...t, isDefault: false });
          return list;
        });
      }
    }
    setBuilderMode(null);
    setEditingTemplate(null);
  }, [editingTemplate]);

  const handleDeleteTemplate = useCallback(async (id: string) => {
    const res = await apiFetch(`/api/user/templates/${id}`, { method: "DELETE" });
    if (res.ok) setTemplates(await res.json());
    setDeleteConfirmId(null);
  }, []);

  const handleSetDefault = useCallback(async (id: string) => {
    const current = templates.find((t) => t.id === id);
    const newDefault = !current?.isDefault;
    const res = await apiFetch(`/api/user/templates/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDefault: newDefault }),
    });
    if (res.ok) {
      const updated = await res.json();
      setTemplates((prev) =>
        prev.map((t) => {
          if (t.id === updated.id) return updated;
          return newDefault ? { ...t, isDefault: false } : t;
        }),
      );
    }
  }, [templates]);

  const handleLanguageChange = useCallback(async (newLang: Lang) => {
    setLang(newLang);
    await apiFetch("/api/user/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: newLang }),
    });
  }, [setLang]);

  const signInMethod = useMemo(() => {
    if (!user) return "";
    return user.providerData?.some((p) => p.providerId === "google.com")
      ? t("profile.google")
      : t("profile.emailPassword");
  }, [user, t]);

  const memberSince = useMemo(() => {
    if (!user?.metadata?.creationTime) return "";
    return new Date(user.metadata.creationTime).toLocaleDateString(lang === "he" ? "he-IL" : "en-IL");
  }, [user, lang]);

  if (loading) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", height: "100vh" }}>
        <TopBar onSearch={() => {}} onCellSearch={() => {}} onClearPlan={() => {}} onLocationSearch={() => {}} hasPlanLoaded={false} isSearching={false} />
        <Toolbar />
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", flex: 1 }}>
          <CircularProgress />
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: "100vh", bgcolor: "background.default" }}>
      <TopBar onSearch={() => {}} onCellSearch={() => {}} onClearPlan={() => {}} onLocationSearch={() => {}} hasPlanLoaded={false} isSearching={false} />
      <Toolbar />

      <Box sx={{ maxWidth: 800, mx: "auto", p: { xs: 2, md: 4 }, width: "100%" }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 3 }}>
          <IconButton onClick={() => navigate(-1)} size="small" sx={{ transform: lang === "he" ? "rotate(180deg)" : undefined }}>
            <ArrowBackIcon />
          </IconButton>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            {t("profile.title")}
          </Typography>
        </Box>

        {/* ─── Profile Info ──────────────────────────────────────────────── */}
        <Card variant="outlined" sx={{ mb: 3, borderRadius: `${radius.md}px` }}>
          <CardContent>
            <Box sx={{ display: "flex", alignItems: "center", gap: 2, mb: 2 }}>
              {photoURL ? (
                <Avatar src={photoURL} imgProps={{ referrerPolicy: "no-referrer" }} sx={{ width: 56, height: 56 }} />
              ) : (
                <AccountCircleIcon sx={{ fontSize: 56, color: "text.secondary" }} />
              )}
              <Box>
                <Typography variant="h6" sx={{ fontWeight: 600 }}>
                  {user?.displayName || "—"}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {user?.email}
                </Typography>
              </Box>
            </Box>

            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1.5 }}>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("profile.signInMethod")}</Typography>
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, mt: 0.5 }}>
                  {user?.providerData?.some((p) => p.providerId === "google.com") ? (
                    <GoogleIcon sx={{ fontSize: 16, color: "text.secondary" }} />
                  ) : (
                    <EmailIcon sx={{ fontSize: 16, color: "text.secondary" }} />
                  )}
                  <Typography variant="body2">{signInMethod}</Typography>
                </Box>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("profile.memberSince")}</Typography>
                <Typography variant="body2" sx={{ mt: 0.5 }}>{memberSince}</Typography>
              </Box>
            </Box>
          </CardContent>
        </Card>

        {/* ─── Language ──────────────────────────────────────────────────── */}
        <Card variant="outlined" sx={{ mb: 3, borderRadius: `${radius.md}px` }}>
          <CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
              {t("profile.language")}
            </Typography>
            <SegmentedControl
              value={lang}
              onChange={(v) => handleLanguageChange(v as Lang)}
              variant="light"
              size="sm"
              sx={{ direction: "ltr", maxWidth: 200 }}
              options={[
                { value: "en", label: "English" },
                { value: "he", label: "עברית" },
              ]}
            />
          </CardContent>
        </Card>

        {/* ─── Excel Templates ───────────────────────────────────────────── */}
        <Card variant="outlined" sx={{ mb: 3, borderRadius: `${radius.md}px` }} id="templates">
          <CardContent sx={{ direction: lang === "he" ? "rtl" : "ltr" }}>
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 0.5 }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                <TableChartIcon color="primary" />
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  {t("profile.templates")}
                </Typography>
              </Box>
              {!builderMode && (
                <Button
                  startIcon={<AddIcon />}
                  size="small"
                  variant="outlined"
                  onClick={() => { setBuilderMode("create"); setEditingTemplate(null); }}
                  sx={{ gap: 0.5, "& .MuiButton-startIcon": { m: 0 } }}
                >
                  {t("profile.createTemplate")}
                </Button>
              )}
            </Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 2 }}>
              {t("profile.templatesSubtitle")}
            </Typography>

            {/* Built-in template */}
            {(() => {
              const isBuiltinActive = !templates.some((t) => t.isDefault);
              return (
                <ListItem
                  onClick={() => {
                    if (!isBuiltinActive) {
                      const defaultTmpl = templates.find((t) => t.isDefault);
                      if (defaultTmpl) handleSetDefault(defaultTmpl.id);
                    }
                  }}
                  sx={{
                    borderRadius: 1,
                    mb: 1,
                    border: "2px solid",
                    borderColor: isBuiltinActive ? "success.main" : "divider",
                    bgcolor: isBuiltinActive ? "rgba(76, 175, 80, 0.06)" : "action.hover",
                    display: "flex",
                    justifyContent: "space-between",
                    cursor: isBuiltinActive ? "default" : "pointer",
                    transition: "all 0.15s ease",
                    "&:hover": isBuiltinActive ? {} : { borderColor: "success.light" },
                  }}
                >
                  <ListItemText
                    primary={t("profile.builtinTemplate")}
                    secondary={t("profile.builtinDescription")}
                    primaryTypographyProps={{ variant: "body2", fontWeight: 600 }}
                    secondaryTypographyProps={{ variant: "caption" }}
                    sx={{ textAlign: "start", direction: lang === "he" ? "rtl" : "ltr" }}
                  />
                </ListItem>
              );
            })()}

            {/* User templates */}
            {templates.map((tmpl) => (
              <ListItem
                key={tmpl.id}
                onClick={() => handleSetDefault(tmpl.id)}
                sx={{
                  borderRadius: 1,
                  mb: 1,
                  border: "2px solid",
                  borderColor: tmpl.isDefault ? "success.main" : "divider",
                  bgcolor: tmpl.isDefault ? "rgba(76, 175, 80, 0.06)" : "background.paper",
                  display: "flex",
                  justifyContent: "space-between",
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                  "&:hover": tmpl.isDefault ? {} : { borderColor: "success.light" },
                }}
              >
                <ListItemText
                  primary={tmpl.name}
                  secondary={`${tmpl.columns.length} ${t("profile.templateColumns")}`}
                  primaryTypographyProps={{ variant: "body2", fontWeight: 600, component: "div" }}
                  secondaryTypographyProps={{ variant: "caption" }}
                  sx={{ flex: "none", textAlign: "right", direction: "rtl" }}
                />
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                  <IconButton
                    size="small"
                    onClick={(e) => { e.stopPropagation(); setEditingTemplate(tmpl); setBuilderMode("edit"); }}
                  >
                    <EditIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" onClick={(e) => { e.stopPropagation(); setDeleteConfirmId(tmpl.id); }}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
              </ListItem>
            ))}

            {templates.length === 0 && !builderMode && (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: "center" }}>
                {t("profile.templatesEmpty")}
                <br />
                <Typography variant="caption" color="text.secondary">
                  {t("profile.templatesHint")}
                </Typography>
              </Typography>
            )}

            {builderMode && (
              <TemplateBuilder
                initial={editingTemplate ?? undefined}
                onSave={handleSaveTemplate}
                onCancel={() => { setBuilderMode(null); setEditingTemplate(null); }}
              />
            )}
          </CardContent>
        </Card>

        {/* ─── Saved Plans ───────────────────────────────────────────────── */}
        <Card variant="outlined" sx={{ mb: 3, borderRadius: `${radius.md}px` }}>
          <CardContent sx={{ direction: lang === "he" ? "rtl" : "ltr" }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
              <BookmarkIcon color="primary" />
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {t("profile.savedPlans")}
              </Typography>
              {savedPlans.length > 0 && (
                <Chip label={savedPlans.length} size="small" variant="outlined" />
              )}
            </Box>

            {savedPlans.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: "center" }}>
                {t("profile.savedPlansEmpty")}
                <br />
                <Typography variant="caption" color="text.secondary">
                  {t("profile.savedPlansHint")}
                </Typography>
              </Typography>
            ) : (
              <List disablePadding>
                {savedPlans.map((plan) => (
                  <ListItem
                    key={plan.planNumber}
                    sx={{
                      bgcolor: "background.paper",
                      borderRadius: 1,
                      mb: 0.5,
                      border: "1px solid",
                      borderColor: "divider",
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <ListItemText
                      primary={plan.planNumber}
                      secondary={[plan.planName, plan.city].filter(Boolean).join(" · ")}
                      primaryTypographyProps={{ variant: "body2", fontWeight: 600, fontFamily: "monospace" }}
                      secondaryTypographyProps={{ variant: "caption" }}
                      sx={{ flex: "none", textAlign: "right", direction: "rtl" }}
                    />
                    <Box sx={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
                      <IconButton
                        size="small"
                        onClick={() => {
                          navigate(`/?plan=${encodeURIComponent(plan.planNumber)}`);
                        }}
                        title={t("profile.openOnMap")}
                      >
                        <MapIcon fontSize="small" />
                      </IconButton>
                      <IconButton size="small" onClick={() => handleRemovePlan(plan.planNumber)} sx={{ ms: 0.5 }}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  </ListItem>
                ))}
              </List>
            )}
          </CardContent>
        </Card>
      </Box>

      {/* Delete template confirmation */}
      <Dialog open={!!deleteConfirmId} onClose={() => setDeleteConfirmId(null)}>
        <DialogTitle>{t("profile.deleteConfirm")}</DialogTitle>
        <DialogActions>
          <Button onClick={() => setDeleteConfirmId(null)}>{t("profile.cancel")}</Button>
          <Button color="error" onClick={() => deleteConfirmId && handleDeleteTemplate(deleteConfirmId)}>
            {t("profile.deleteTemplate")}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
