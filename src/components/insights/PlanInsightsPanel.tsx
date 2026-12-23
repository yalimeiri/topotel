import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Divider from "@mui/material/Divider";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import LandscapeIcon from "@mui/icons-material/Landscape";
import BalanceIcon from "@mui/icons-material/Balance";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import HistoryIcon from "@mui/icons-material/History";
import GavelIcon from "@mui/icons-material/Gavel";
import type { PlanSummary } from "../../types/PlanInsights";
import type { SourceRef, SourceRefsMap } from "../../contexts/SourceRefsContext";
import AnimatedSection, { staggerSx, ANIM_DURATION_MS } from "./AnimatedSection";
import TypewriterText from "./TypewriterText";
import SourceRefIcon from "./SourceRefIcon";
import { useTranslation } from "../../i18n";

interface PlanInsightsPanelProps {
  summary: PlanSummary;
  sourceRefs?: SourceRefsMap;
  onSourceRefClick?: (ref: SourceRef) => void;
}

function fmtNum(n: number): string {
  return n === 0 ? "—" : n.toLocaleString("he-IL");
}

export default function PlanInsightsPanel({ summary, sourceRefs, onSourceRefClick }: PlanInsightsPanelProps) {
  const { lang } = useTranslation();
  const isRtl = lang === "he";
  let si = 0;

  const refIcon = (key: string) => {
    const ref = sourceRefs?.[key];
    if (!ref || !onSourceRefClick) return null;
    return <SourceRefIcon sourceRef={ref} onClick={onSourceRefClick} />;
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {/* AI Summary box */}
      {summary.plan_purpose && (
        <AnimatedSection index={si++}>
          <Paper variant="outlined" sx={{
            p: 2, borderRadius: 2,
            borderColor: "primary.main", bgcolor: "action.hover",
            direction: isRtl ? "rtl" : "ltr",
          }}>
            <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, flexDirection: isRtl ? "row-reverse" : "row" }}>
              <AutoAwesomeIcon sx={{ fontSize: 18, color: "primary.main", mt: 0.3, flexShrink: 0 }} />
              <TypewriterText
                text={summary.plan_purpose}
                startDelayMs={ANIM_DURATION_MS * 0.7}
                sx={{ lineHeight: 1.8, textAlign: "start", flex: 1 }}
              />
              {refIcon("plan_summary.plan_purpose")}
            </Box>
          </Paper>
        </AnimatedSection>
      )}

      {/* Headline numbers — only populated cards */}
      {(() => {
        const cards = [
          { value: summary.total_units, label: 'יח"ד' },
          { value: summary.total_building_area_above_sqm, label: 'מ"ר מעל' },
          { value: summary.pl_area_dunam, label: "דונם" },
        ].filter((c) => c.value > 0);
        if (cards.length === 0) return null;
        return (
          <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${cards.length}, 1fr)`, gap: 1 }}>
            {cards.map((c) => (
              <Paper key={c.label} variant="outlined" sx={{ p: 1.5, borderRadius: 2, textAlign: "center", ...staggerSx(si++) }}>
                <Typography variant="h5" color="primary" sx={{ fontWeight: 700 }}>{fmtNum(c.value)}</Typography>
                <Typography variant="caption" color="text.secondary">{c.label}</Typography>
              </Paper>
            ))}
          </Box>
        );
      })()}

      {/* Plan info — 2-column table, only populated rows */}
      {(() => {
        const rows = ([
          ["סוג תכנית", summary.plan_type],
          ["ועדה", summary.authorizing_committee],
          ["יוזם", summary.initiator],
          ["אדריכל", summary.lead_architect],
          ["רשות", summary.municipality_name],
          ["מחוז", summary.plan_county_name],
        ] as [string, string][]).filter(([, v]) => !!v);
        if (rows.length === 0) return null;
        return (
          <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", ...staggerSx(si++) }}>
            <Table size="small" sx={{ direction: isRtl ? "rtl" : "ltr" }}>
              <TableBody>
                {rows.map(([label, value]) => (
                  <TableRow key={label} sx={{ "&:last-child td": { borderBottom: 0 }, ...staggerSx(si++) }}>
                    <TableCell sx={{ fontWeight: 600, color: "text.secondary", whiteSpace: "nowrap", width: "30%", py: 0.75, textAlign: isRtl ? "right" : "left" }}>
                      {label}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 500, py: 0.75, textAlign: isRtl ? "right" : "left" }}>
                      {value}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        );
      })()}

      {(summary.key_provisions ?? []).length > 0 && <Divider sx={staggerSx(si++)} />}

      {/* Key Provisions */}
      {(summary.key_provisions ?? []).length > 0 && (
        <Box>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1, display: "flex", alignItems: "center", gap: 0.5, ...staggerSx(si++) }}>
            <GavelIcon sx={{ fontSize: 16 }} /> הוראות מרכזיות {refIcon("plan_summary.key_provisions")}
          </Typography>
          <Paper variant="outlined" sx={{ borderRadius: 2, p: 1.5, ...staggerSx(si++) }}>
            {(summary.key_provisions ?? []).map((prov, i) => (
              <Typography key={i} variant="body2" sx={{
                mb: i < (summary.key_provisions ?? []).length - 1 ? 1 : 0,
                lineHeight: 1.7,
                textAlign: "start",
                ...staggerSx(si++),
              }}>
                {i + 1}. {prov}
              </Typography>
            ))}
          </Paper>
        </Box>
      )}

      {/* Land Use Before/After */}
      {((summary.land_use_before ?? []).length > 0 || (summary.land_use_after ?? []).length > 0) && (
        <Box>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1, display: "flex", alignItems: "center", gap: 0.5, ...staggerSx(si++) }}>
            <LandscapeIcon sx={{ fontSize: 16 }} /> מאזן שטחים
            {refIcon("plan_summary.land_use_before") || refIcon("plan_summary.land_use_after")}
          </Typography>

          {/* Before */}
          {(summary.land_use_before ?? []).length > 0 && (<>
            <Typography variant="caption" sx={{ fontWeight: 600, mb: 0.5, display: "block", color: "text.secondary", ...staggerSx(si++) }}>
              מצב קיים
            </Typography>
            <Paper variant="outlined" sx={{ borderRadius: 2, mb: 1.5, overflow: "hidden", ...staggerSx(si++) }}>
              <Table size="small" sx={{ direction: isRtl ? "rtl" : "ltr" }}>
                <TableHead>
                  <TableRow sx={staggerSx(si++)}>
                    <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>ייעוד</TableCell>
                    <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>%</TableCell>
                    <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>שטח (מ"ר)</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(summary.land_use_before ?? []).slice(0, 5).map((lu) => (
                    <TableRow key={lu.designation} sx={staggerSx(si++)}>
                      <TableCell sx={{ py: 0.5, textAlign: "start" }}>{lu.designation}</TableCell>
                      <TableCell sx={{ py: 0.5, textAlign: "start" }}>{lu.pct}%</TableCell>
                      <TableCell sx={{ py: 0.5, textAlign: "start" }}>{fmtNum(lu.area_sqm)}</TableCell>
                    </TableRow>
                  ))}
                  {(summary.land_use_before ?? []).length > 5 && (
                    <TableRow sx={staggerSx(si++)}>
                      <TableCell colSpan={3} sx={{ py: 0.5, color: "text.secondary", fontStyle: "italic", textAlign: "start" }}>
                        + {(summary.land_use_before ?? []).length - 5} ייעודים נוספים
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Paper>
          </>)}

          {/* After */}
          {(summary.land_use_after ?? []).length > 0 && (<>
            <Typography variant="caption" sx={{ fontWeight: 600, mb: 0.5, display: "block", color: "text.secondary", ...staggerSx(si++) }}>
              מצב מוצע
            </Typography>
            <Paper variant="outlined" sx={{ borderRadius: 2, borderColor: "primary.light", overflow: "hidden", ...staggerSx(si++) }}>
              <Table size="small" sx={{ direction: isRtl ? "rtl" : "ltr" }}>
                <TableHead>
                  <TableRow sx={staggerSx(si++)}>
                    <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>ייעוד</TableCell>
                    <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>%</TableCell>
                    <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>שטח (מ"ר)</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(summary.land_use_after ?? []).slice(0, 6).map((lu) => (
                    <TableRow key={lu.designation} sx={staggerSx(si++)}>
                      <TableCell sx={{ py: 0.5, textAlign: "start" }}>{lu.designation}</TableCell>
                      <TableCell sx={{ py: 0.5, textAlign: "start" }}>{lu.pct}%</TableCell>
                      <TableCell sx={{ py: 0.5, textAlign: "start" }}>{fmtNum(lu.area_sqm)}</TableCell>
                    </TableRow>
                  ))}
                  {(summary.land_use_after ?? []).length > 6 && (
                    <TableRow sx={staggerSx(si++)}>
                      <TableCell colSpan={3} sx={{ py: 0.5, color: "text.secondary", fontStyle: "italic", textAlign: "start" }}>
                        + {(summary.land_use_after ?? []).length - 6} ייעודים נוספים
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Paper>
          </>)}
        </Box>
      )}

      {/* Global Rules */}
      {(() => {
        const gr = summary.global_rules;
        if (!gr) return null;
        const tableRows = [
          gr.small_unit_pct > 0 && { label: "דירות קטנות", value: `${gr.small_unit_pct}%` },
          gr.micro_unit_pct > 0 && { label: "מיקרו-דירות", value: `${gr.micro_unit_pct}%` },
          gr.shared_amenity_sqm_per_unit > 0 && { label: "שירותים משותפים", value: `${gr.shared_amenity_sqm_per_unit} מ"ר ליח"ד` },
        ].filter(Boolean) as { label: string; value: string }[];
        const hasChips = gr.basement_zero_setback || gr.colonnade_excluded_from_area;
        if (tableRows.length === 0 && !hasChips) return null;
        return (
          <Box>
            <Typography variant="subtitle2" color="primary" sx={{ mb: 1, display: "flex", alignItems: "center", gap: 0.5, ...staggerSx(si++) }}>
              <BalanceIcon sx={{ fontSize: 16 }} /> כללי תכנון {refIcon("plan_summary.global_rules")}
            </Typography>
            <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", ...staggerSx(si++) }}>
              {tableRows.length > 0 && (
                <Table size="small" sx={{ direction: isRtl ? "rtl" : "ltr" }}>
                  <TableBody>
                    {tableRows.map((row, i) => (
                      <TableRow key={row.label} sx={{ ...(i === tableRows.length - 1 && !hasChips ? { "&:last-child td": { borderBottom: 0 } } : {}), ...staggerSx(si++) }}>
                        <TableCell sx={{ fontWeight: 600, color: "text.secondary", whiteSpace: "nowrap", width: "30%", py: 0.75, textAlign: isRtl ? "right" : "left" }}>
                          {row.label}
                        </TableCell>
                        <TableCell sx={{ fontWeight: 500, py: 0.75, textAlign: isRtl ? "right" : "left" }}>
                          {row.value}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {hasChips && (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, p: 1.5, pt: 0.5 }}>
                  {gr.basement_zero_setback && (
                    <Chip label="מרתף בקו אפס" size="small" variant="outlined" sx={{ ...staggerSx(si++) }} />
                  )}
                  {gr.colonnade_excluded_from_area && (
                    <Chip label="קולונדה לא נספרת בשטח" size="small" variant="outlined" sx={{ ...staggerSx(si++) }} />
                  )}
                </Box>
              )}
            </Paper>
          </Box>
        );
      })()}

      {/* Definitions */}
      {(() => {
        const defs = summary.definitions;
        if (!defs) return null;
        const rows = [
          defs.micro_unit_max_sqm > 0 && { label: "מיקרו-דירה", value: `עד ${defs.micro_unit_max_sqm} מ"ר` },
          defs.small_unit_max_sqm > 0 && { label: "דירה קטנה", value: `עד ${defs.small_unit_max_sqm} מ"ר` },
          ...(defs.other ?? []).filter((d) => d.term && d.definition).map((d) => ({ label: d.term, value: d.definition })),
        ].filter(Boolean) as { label: string; value: string }[];
        if (rows.length === 0) return null;
        return (
          <Box>
            <Typography variant="subtitle2" color="primary" sx={{ mb: 1, display: "flex", alignItems: "center", gap: 0.5, ...staggerSx(si++) }}>
              <InfoOutlinedIcon sx={{ fontSize: 16 }} /> הגדרות {refIcon("plan_summary.definitions")}
            </Typography>
            <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", ...staggerSx(si++) }}>
              <Table size="small" sx={{ direction: isRtl ? "rtl" : "ltr" }}>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.label} sx={{ "&:last-child td": { borderBottom: 0 }, ...staggerSx(si++) }}>
                      <TableCell sx={{ fontWeight: 600, color: "text.secondary", whiteSpace: "nowrap", width: "30%", py: 0.75, textAlign: isRtl ? "right" : "left" }}>
                        {row.label}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 500, py: 0.75, textAlign: isRtl ? "right" : "left" }}>
                        {row.value}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          </Box>
        );
      })()}

      {/* Prior Plans */}
      {(summary.prior_plans ?? []).length > 0 && (
        <Box>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1, display: "flex", alignItems: "center", gap: 0.5, ...staggerSx(si++) }}>
            <HistoryIcon sx={{ fontSize: 16 }} /> תכניות קודמות {refIcon("plan_summary.prior_plans")}
          </Typography>
          <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", ...staggerSx(si++) }}>
            <Table size="small" sx={{ direction: isRtl ? "rtl" : "ltr" }}>
              <TableHead>
                <TableRow sx={staggerSx(si++)}>
                  <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>תכנית</TableCell>
                  <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>סוג</TableCell>
                  <TableCell sx={{ fontWeight: 600, py: 0.5, textAlign: "start" }}>תאריך</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {[...(summary.prior_plans ?? [])]
                  .sort((a, b) => {
                    const [da, ma, ya] = a.date.split("/").map(Number);
                    const [db, mb, yb] = b.date.split("/").map(Number);
                    return (yb - ya) || (mb - ma) || (db - da);
                  })
                  .map((pp) => (
                  <TableRow key={pp.plan_number} sx={staggerSx(si++)}>
                    <TableCell sx={{ py: 0.5, textAlign: "start" }}>{pp.plan_number}</TableCell>
                    <TableCell sx={{ py: 0.5, textAlign: "start" }}>{pp.relation_type}</TableCell>
                    <TableCell sx={{ py: 0.5, textAlign: "start" }}>{pp.date}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        </Box>
      )}

      {/* Footnotes */}
      {(summary.footnotes ?? []).length > 0 && (() => {
        const stripNum = (t: string) => t.replace(/^\(?\d+\)?[\.\):]?\s*/, "");
        const seen = new Set<string>();
        const unique = (summary.footnotes ?? []).filter((fn) => {
          const clean = stripNum(fn.text);
          if (seen.has(clean)) return false;
          seen.add(clean);
          return true;
        });

        return (
          <Box>
            <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 0.5, display: "flex", alignItems: "center", gap: 0.5, ...staggerSx(si++) }}>
              הערות שוליים {refIcon("plan_summary.footnotes")}
            </Typography>
            <Box sx={{ paddingInlineStart: 1 }}>
              {unique.map((fn, i) => (
                <Typography key={fn.num} variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.25, ...staggerSx(si++) }}>
                  ({i + 1}) {stripNum(fn.text)}
                </Typography>
              ))}
            </Box>
          </Box>
        );
      })()}

      <Typography variant="caption" color="text.secondary"
        sx={{ display: "block", mt: 2, textAlign: "center", ...staggerSx(si++) }}>
        חולץ ע"י Gemini 2.5 Flash + Topotel AI
      </Typography>
    </Box>
  );
}
