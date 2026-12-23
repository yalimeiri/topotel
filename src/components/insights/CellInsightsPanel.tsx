import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import LinearProgress from "@mui/material/LinearProgress";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableRow from "@mui/material/TableRow";
import HomeWorkIcon from "@mui/icons-material/HomeWork";
import HeightIcon from "@mui/icons-material/Height";
import GridViewIcon from "@mui/icons-material/GridView";
import SquareFootIcon from "@mui/icons-material/SquareFoot";
import HotelIcon from "@mui/icons-material/Hotel";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import BlockIcon from "@mui/icons-material/Block";
import { useTheme } from "@mui/material/styles";
import type { SxProps, Theme } from "@mui/material/styles";
import { iconLeadingRow } from "../../lib/iconLeadingRow";
import type { CellProfile } from "../../types/PlanInsights";
import type { SourceRef, SourceRefsMap } from "../../contexts/SourceRefsContext";
import AnimatedSection, { staggerSx } from "./AnimatedSection";
import SourceRefIcon from "./SourceRefIcon";
import { useTranslation } from "../../i18n";

interface CellInsightsPanelProps {
  cell: CellProfile;
  sourceRefs?: SourceRefsMap;
  onSourceRefClick?: (ref: SourceRef) => void;
}

function fmtNum(n: number): string {
  return n === 0 ? "—" : n.toLocaleString("he-IL");
}

function buildSummary(cell: CellProfile): string {
  const parts: string[] = [];

  if (cell.building_rights.num_units > 0) {
    parts.push(`${fmtNum(cell.building_rights.num_units)} יח"ד`);
  }
  if (cell.has_hotel) {
    parts.push("אכסון מלונאי");
  }

  const commercial = cell.permitted_uses.ground_floor.some(
    (u) => u.includes("מסחר") || u.includes("אוכל")
  );
  if (commercial && !cell.has_hotel) {
    parts.push("מסחר");
  }

  if (cell.building_rights.floors_above > 0) {
    parts.push(`עד ${cell.building_rights.floors_above} קומות`);
  }

  if (parts.length === 0) return `${cell.designation}`;
  return parts.join(" · ");
}

function DataRow({ label, value, bold, highlight, isLast, sx: extraSx }: {
  label: string;
  value: string;
  bold?: boolean;
  highlight?: boolean;
  isLast?: boolean;
  sx?: SxProps<Theme>;
}) {
  const { lang } = useTranslation();
  const isRtl = lang === "he";
  const align = isRtl ? "right" : "left";
  return (
    <TableRow sx={{ ...(isLast ? { "&:last-child td": { borderBottom: 0 } } : {}), ...extraSx }}>
      <TableCell sx={{ fontWeight: 600, color: "text.secondary", whiteSpace: "nowrap", width: "30%", py: 0.75, textAlign: align }}>
        {label}
      </TableCell>
      <TableCell sx={{ fontWeight: bold ? 700 : 500, color: highlight ? "primary.main" : "text.primary", py: 0.75, textAlign: align }}>
        {value}
      </TableCell>
    </TableRow>
  );
}

export default function CellInsightsPanel({ cell, sourceRefs, onSourceRefClick }: CellInsightsPanelProps) {
  const { lang } = useTranslation();
  const isRtl = lang === "he";
  const summary = buildSummary(cell);
  let si = 0;

  const refIcon = (field: string) => {
    const key = `cells.${cell.cell_number}.${field}`;
    const ref = sourceRefs?.[key];
    if (!ref || !onSourceRefClick) return null;
    return <SourceRefIcon sourceRef={ref} onClick={onSourceRefClick} />;
  };

  if (cell.is_arcgis_stub || cell.is_pdf_stub) {
    const notice = cell.is_pdf_stub
      ? { title: "פרטי תא לא חולצו", body: "תא זה מופיע בטבלה 3.1 של התוכנית אך פרטי סעיף 5 לא חולצו בתהליך הניתוח. ניתן לעיין במסמך התוכנית לפרטים מלאים." }
      : { title: "מידע AI לא זמין לתא זה", body: "תא זה מופיע על המפה אך לא חולץ מהתוכנית בתהליך הניתוח. ניתן לעיין במסמך התוכנית לפרטים מלאים." };

    return (
      <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <AnimatedSection index={0}>
          <Paper
            elevation={0}
            sx={{
              p: 2,
              borderRadius: 2,
              background: "linear-gradient(135deg, #f0fdfa 0%, #f0f9ff 100%)",
              border: "1px solid",
              borderColor: "primary.light",
            }}
          >
            <Typography variant="h6" sx={{ fontWeight: 700, fontSize: "1.15rem", mb: 0.5 }}>
              תא שטח {cell.cell_number}
            </Typography>
            <Typography variant="body2" color="text.secondary">{cell.designation}</Typography>
            {cell.plot_size_sqm > 0 && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                שטח: {fmtNum(Math.round(cell.plot_size_sqm))} מ״ר
              </Typography>
            )}
          </Paper>
        </AnimatedSection>
        <AnimatedSection index={1}>
          <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
              <WarningAmberIcon sx={{ fontSize: 18, color: "warning.main" }} />
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{notice.title}</Typography>
            </Box>
            <Typography variant="caption" color="text.secondary">{notice.body}</Typography>
          </Paper>
        </AnimatedSection>
      </Box>
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, direction: isRtl ? "rtl" : "ltr" }}>
      {/* ── Header ── */}
      <AnimatedSection index={si++}>
        <Paper
          elevation={0}
          sx={{
            p: 2,
            borderRadius: 2,
            background: "linear-gradient(135deg, #f0fdfa 0%, #f0f9ff 100%)",
            border: "1px solid",
            borderColor: "primary.light",
          }}
        >
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", mb: 1 }}>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 700, fontSize: "1.15rem", lineHeight: 1.3 }}>
                תא שטח {cell.cell_number}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {cell.designation}
              </Typography>
            </Box>
            {cell.has_completion_cell > 0 && (
              <Chip
                label={`השלמה: ${cell.has_completion_cell}`}
                size="small"
                sx={{ bgcolor: "primary.50", color: "primary.dark", fontWeight: 600, fontSize: "0.7rem" }}
              />
            )}
          </Box>
          <Typography variant="body2" sx={{ fontWeight: 500, color: "primary.dark" }}>
            {summary}
          </Typography>
        </Paper>
      </AnimatedSection>

      {/* ── Key Metrics Grid — only populated cards ── */}
      {(() => {
        const cards: { icon: React.ReactNode; value: string; unit: string; label: string; accent?: boolean }[] = [];
        if (cell.building_rights.total_sqm > 0)
          cards.push({ icon: <SquareFootIcon sx={{ fontSize: 18 }} />, value: fmtNum(cell.building_rights.total_sqm), unit: 'מ"ר', label: 'סה"כ בניה' });
        if (cell.plot_size_sqm > 0)
          cards.push({ icon: <GridViewIcon sx={{ fontSize: 18 }} />, value: fmtNum(cell.plot_size_sqm), unit: 'מ"ר', label: "שטח מגרש" });
        if (cell.building_rights.floors_above > 0)
          cards.push({ icon: <HeightIcon sx={{ fontSize: 18 }} />, value: `${cell.building_rights.floors_above}`, unit: "קומות", label: "גובה מקסימלי" });
        if (cell.building_rights.num_units > 0)
          cards.push({ icon: <HomeWorkIcon sx={{ fontSize: 18 }} />, value: fmtNum(cell.building_rights.num_units), unit: 'יח"ד', label: "דירות" });
        else if (cell.has_hotel && cell.hotel_min_sqm > 0)
          cards.push({ icon: <HotelIcon sx={{ fontSize: 18 }} />, value: fmtNum(cell.hotel_min_sqm), unit: 'מ"ר מינ׳', label: "מלון", accent: true });
        else if (cell.building_rights.coverage_pct > 0)
          cards.push({ icon: <GridViewIcon sx={{ fontSize: 18 }} />, value: `${cell.building_rights.coverage_pct}%`, unit: "", label: "תכסית" });
        if (cards.length === 0) return null;
        return (
          <Box sx={{ display: "grid", gridTemplateColumns: cards.length === 1 ? "1fr" : "1fr 1fr", gap: 1 }}>
            {cards.map((c) => (
              <MetricCard key={c.label} icon={c.icon} value={c.value} unit={c.unit} label={c.label} accent={c.accent} sx={staggerSx(si++)} />
            ))}
          </Box>
        );
      })()}

      {/* ── Building Area Breakdown — only populated rows ── */}
      {(() => {
        const br = cell.building_rights;
        const rows: { label: string; value: string; bold?: boolean; highlight?: boolean }[] = [];
        if (br.above_ground_sqm > 0)
          rows.push({ label: "מעל קרקע", value: `${fmtNum(br.above_ground_sqm)} מ"ר` });
        if (br.below_ground_sqm > 0)
          rows.push({ label: "מתחת לקרקע", value: `${fmtNum(br.below_ground_sqm)} מ"ר` });
        if (br.total_sqm > 0)
          rows.push({ label: 'סה"כ', value: `${fmtNum(br.total_sqm)} מ"ר`, bold: true, highlight: true });
        if (br.coverage_pct > 0)
          rows.push({ label: "תכסית", value: `${br.coverage_pct}%` });
        if (br.floors_above > 0 || br.floors_below > 0) {
          const parts = [];
          if (br.floors_above > 0) parts.push(`${br.floors_above} מעל`);
          if (br.floors_below > 0) parts.push(`${br.floors_below} מתחת`);
          rows.push({ label: "קומות", value: parts.join(" · ") });
        }
        if (br.num_units > 0)
          rows.push({
            label: 'יח"ד',
            value: br.avg_unit_size_sqm > 0
              ? `${fmtNum(br.num_units)} (ממוצע ${br.avg_unit_size_sqm} מ"ר)`
              : `${fmtNum(br.num_units)}`,
            bold: true,
          });
        if (br.balcony_sqm > 0)
          rows.push({ label: "מרפסות", value: `${fmtNum(br.balcony_sqm)} מ"ר` });
        if (rows.length === 0) return null;
        return (
          <Box>
            <SectionTitle sx={staggerSx(si++)}>פירוט שטחי בניה {refIcon("building_rights")}</SectionTitle>
            <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", ...staggerSx(si++) }}>
              <Table size="small" sx={{ direction: isRtl ? "rtl" : "ltr" }}>
                <TableBody>
                  {rows.map((row, i) => (
                    <DataRow key={row.label} label={row.label} value={row.value} bold={row.bold} highlight={row.highlight} isLast={i === rows.length - 1} sx={staggerSx(si++)} />
                  ))}
                </TableBody>
              </Table>
            </Paper>
          </Box>
        );
      })()}

      {/* ── Usage Breakdown (only if multiple uses) — each usage card ── */}
      {cell.building_rights_rows.length > 1 && (
        <Box>
          <SectionTitle sx={staggerSx(si++)}>חלוקה לפי שימוש {refIcon("building_rights_rows")}</SectionTitle>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
            {cell.building_rights_rows.map((row, i) => {
              const totalAbove = cell.building_rights.above_ground_sqm || 1;
              const pct = Math.round((row.area_sqm / totalAbove) * 100);
              return (
                <Paper key={i} variant="outlined" sx={{ borderRadius: 1.5, p: 1.25, overflow: "hidden", ...staggerSx(si++) }}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{row.use}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {fmtNum(row.area_sqm)} מ"ר
                    </Typography>
                  </Box>
                  <LinearProgress
                    variant="determinate"
                    value={Math.min(pct, 100)}
                    sx={{
                      height: 4,
                      borderRadius: 2,
                      bgcolor: "grey.100",
                      transform: isRtl ? "scaleX(-1)" : "none",
                      "& .MuiLinearProgress-bar": { borderRadius: 2 },
                    }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 0.25, display: "block" }}>
                    {pct}% משטח הבניה
                  </Typography>
                </Paper>
              );
            })}
          </Box>
        </Box>
      )}

      {/* ── Permitted Uses — each floor section ── */}
      {(cell.permitted_uses.ground_floor.length > 0 || cell.permitted_uses.upper_floors.length > 0 || cell.permitted_uses.below_ground.length > 0) && (
        <Box>
          <SectionTitle sx={staggerSx(si++)}>מה מותר לבנות {refIcon("permitted_uses")}</SectionTitle>
          <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", ...staggerSx(si++) }}>
            {cell.permitted_uses.ground_floor.length > 0 && (
              <FloorSection label="קומת קרקע" uses={cell.permitted_uses.ground_floor} sx={staggerSx(si++)} />
            )}
            {cell.permitted_uses.upper_floors.length > 0 && (
              <FloorSection label="קומות עליונות" uses={cell.permitted_uses.upper_floors} border sx={staggerSx(si++)} />
            )}
            {cell.permitted_uses.below_ground.length > 0 && (
              <FloorSection label="מתחת לקרקע" uses={cell.permitted_uses.below_ground} border muted sx={staggerSx(si++)} />
            )}
          </Paper>
        </Box>
      )}

      {/* ── Construction Rules — each rule ── */}
      {(cell.construction_rules.colonnade_required ||
        cell.construction_rules.min_floors_main_street > 0 ||
        cell.construction_rules.no_above_ground_parking ||
        cell.construction_rules.green_area_min_pct > 0 ||
        cell.construction_rules.active_frontage_min_pct > 0) && (
        <Box>
          <SectionTitle sx={staggerSx(si++)}>דרישות בינוי {refIcon("construction_rules")}</SectionTitle>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
            {cell.construction_rules.min_floors_main_street > 0 && (
              <RuleRow icon="check" text={`מינימום ${cell.construction_rules.min_floors_main_street} קומות לרחוב ראשי`} sx={staggerSx(si++)} />
            )}
            {cell.construction_rules.colonnade_required && (
              <RuleRow icon="check" text={`קולונדה ברוחב ${cell.construction_rules.colonnade_width_m} מ׳`} sx={staggerSx(si++)} />
            )}
            {cell.construction_rules.active_frontage_min_pct > 0 && (
              <RuleRow icon="check" text={`חזית פעילה: לפחות ${cell.construction_rules.active_frontage_min_pct}%`} sx={staggerSx(si++)} />
            )}
            {cell.construction_rules.no_above_ground_parking && (
              <RuleRow icon="block" text="אסורה חניה עילית" sx={staggerSx(si++)} />
            )}
            {cell.construction_rules.green_area_min_pct > 0 && (
              <RuleRow icon="check" text={`${cell.construction_rules.green_area_min_pct}% שטח גינון`} sx={staggerSx(si++)} />
            )}
          </Box>
        </Box>
      )}

      {/* ── Special Conditions — each condition ── */}
      {cell.special_conditions.length > 0 && (
        <Box>
          <SectionTitle warning sx={staggerSx(si++)}>תנאים מיוחדים {refIcon("special_conditions")}</SectionTitle>
          <Paper
            variant="outlined"
            sx={{
              borderRadius: 2,
              borderColor: "#f59e0b",
              bgcolor: "#fffbeb",
              overflow: "hidden",
              ...staggerSx(si++),
            }}
          >
            {cell.special_conditions.map((c, i) => (
              <Box
                key={i}
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 1,
                  direction: isRtl ? "rtl" : "ltr",
                  px: 1.5,
                  py: 1,
                  "&:not(:last-child)": { borderBottom: "1px solid #fde68a" },
                  ...(staggerSx(si++) as Record<string, unknown>),
                }}
              >
                <WarningAmberIcon sx={{ fontSize: 14, color: "#d97706", mt: 0.3, flexShrink: 0 }} />
                <Typography variant="body2" sx={{ lineHeight: 1.6, textAlign: isRtl ? "right" : "left" }}>{c}</Typography>
              </Box>
            ))}
          </Paper>
        </Box>
      )}

      {/* ── Overlays — each chip ── */}
      {cell.overlays.length > 0 && (
        <Box>
          <SectionTitle sx={staggerSx(si++)}>סימונים בתשריט {refIcon("overlays")}</SectionTitle>
          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
            {cell.overlays.map((o) => (
              <Chip
                key={o}
                label={o}
                size="small"
                sx={{
                  fontSize: "0.72rem",
                  bgcolor: o.includes("עתיקות") ? "#fef2f2" : o.includes("השפעה") || o.includes("סייסמי") ? "#fffbeb" : "#f8fafc",
                  color: o.includes("עתיקות") ? "#b91c1c" : o.includes("השפעה") || o.includes("סייסמי") ? "#92400e" : "#455A64",
                  border: "1px solid",
                  borderColor: o.includes("עתיקות") ? "#fecaca" : o.includes("השפעה") || o.includes("סייסמי") ? "#fde68a" : "#e2e8f0",
                  ...staggerSx(si++),
                }}
              />
            ))}
          </Box>
        </Box>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ textAlign: "center", mt: 1, ...staggerSx(si++) }}>
        חולץ ע"י Gemini 2.5 Flash + Topotel AI
      </Typography>
    </Box>
  );
}

/* ── Sub-components ── */

function MetricCard({ icon, value, unit, label, accent, sx: extraSx }: {
  icon: React.ReactNode;
  value: string;
  unit: string;
  label: string;
  accent?: boolean;
  sx?: SxProps<Theme>;
}) {
  return (
    <Paper
      variant="outlined"
      sx={{
        p: 1.25,
        borderRadius: 2,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 0.25,
        borderColor: accent ? "secondary.light" : "divider",
        bgcolor: accent ? "#fffbeb" : "transparent",
        ...extraSx,
      }}
    >
      <Box sx={{ color: accent ? "secondary.main" : "primary.main", display: "flex" }}>{icon}</Box>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.5 }}>
        <Typography variant="h6" sx={{ fontWeight: 700, fontSize: "1.1rem", lineHeight: 1, color: accent ? "secondary.dark" : "text.primary" }}>
          {value}
        </Typography>
        {unit && (
          <Typography variant="caption" color="text.secondary">{unit}</Typography>
        )}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.68rem" }}>{label}</Typography>
    </Paper>
  );
}

function SectionTitle({ children, warning, sx: extraSx }: { children: React.ReactNode; warning?: boolean; sx?: SxProps<Theme> }) {
  return (
    <Typography
      variant="overline"
      sx={{
        display: "block",
        mb: 0.75,
        fontSize: "0.7rem",
        fontWeight: 700,
        letterSpacing: 1,
        color: warning ? "#d97706" : "primary.main",
        ...extraSx,
      }}
    >
      {children}
    </Typography>
  );
}

function FloorSection({ label, uses, border, muted, sx: extraSx }: {
  label: string;
  uses: string[];
  border?: boolean;
  muted?: boolean;
  sx?: SxProps<Theme>;
}) {
  return (
    <Box sx={{ px: 1.5, py: 1.25, ...(border ? { borderTop: "1px solid", borderColor: "divider" } : {}), ...extraSx }}>
      <Typography variant="caption" sx={{ fontWeight: 700, color: muted ? "text.disabled" : "text.secondary", display: "block", mb: 0.5 }}>
        {label}
      </Typography>
      <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
        {uses.map((u) => (
          <Chip
            key={u}
            label={u}
            size="small"
            sx={{
              height: 24,
              fontSize: "0.72rem",
              bgcolor: muted ? "#f8fafc" : "#f0fdfa",
              color: muted ? "#94a3b8" : "#0f766e",
              border: "1px solid",
              borderColor: muted ? "#e2e8f0" : "#99f6e4",
            }}
          />
        ))}
      </Box>
    </Box>
  );
}

function RuleRow({ icon, text, sx: extraSx }: { icon: "check" | "block"; text: string; sx?: SxProps<Theme> }) {
  const theme = useTheme();
  const { lang } = useTranslation();
  const isRtl = lang === "he";
  return (
    <Box sx={{
      ...iconLeadingRow(theme, { alignItems: "center" }),
      // iconLeadingRow sets row-reverse in RTL to keep icons visually-left.
      // Here we want the native RTL behaviour: icon on the right, so reset to "row"
      // and let the inherited document direction handle ordering.
      ...(isRtl && { flexDirection: "row" }),
      py: 0.5,
      ...extraSx,
    }}>
      {icon === "check" ? (
        <CheckCircleOutlineIcon sx={{ fontSize: 15, color: "primary.main", flexShrink: 0 }} />
      ) : (
        <BlockIcon sx={{ fontSize: 15, color: "error.main", flexShrink: 0 }} />
      )}
      <Typography variant="body2">{text}</Typography>
    </Box>
  );
}
