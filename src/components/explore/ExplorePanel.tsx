import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import PlaceIcon from "@mui/icons-material/Place";

import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import MapOutlinedIcon from "@mui/icons-material/MapOutlined";
import StarIcon from "@mui/icons-material/Star";
import DirectionsTransitIcon from "@mui/icons-material/DirectionsTransit";
import ApartmentIcon from "@mui/icons-material/Apartment";
import LayersIcon from "@mui/icons-material/Layers";
import PeopleOutlineIcon from "@mui/icons-material/PeopleOutline";
import AccountBalanceIcon from "@mui/icons-material/AccountBalance";
import SchoolIcon from "@mui/icons-material/School";
import LocalHospitalIcon from "@mui/icons-material/LocalHospital";
import ShoppingCartIcon from "@mui/icons-material/ShoppingCart";
import ParkIcon from "@mui/icons-material/Park";
import { motion, AnimatePresence } from "framer-motion";
import { staggerContainer, staggerItem } from "../../motion";
import { radius } from "../../theme";
import { useTranslation } from "../../i18n";
import type { EnrichState, SourceData } from "../../hooks/useLocationEnrich";

const MotionBox = motion.create(Box);

interface ExplorePanelProps {
  enrichState: EnrichState;
}

const PLACE_TYPE_LABELS: Record<string, string> = {
  restaurant: "🍽️",
  cafe: "☕",
  school: "🏫",
  hospital: "🏥",
  park: "🌳",
  supermarket: "🛒",
  pharmacy: "💊",
  bank: "🏦",
  gas_station: "⛽",
  gym: "💪",
  synagogue: "🕍",
  mosque: "🕌",
  church: "⛪",
  lodging: "🏨",
  shopping_mall: "🛍️",
  bus_station: "🚌",
};

function getPlaceEmoji(types: string[]): string {
  for (const t of types) {
    if (PLACE_TYPE_LABELS[t]) return PLACE_TYPE_LABELS[t];
  }
  return "📍";
}

const DISTANCE_CATEGORY_ICONS: Record<string, React.ReactNode> = {
  transport: <DirectionsTransitIcon sx={{ fontSize: 16 }} />,
  education: <SchoolIcon sx={{ fontSize: 16 }} />,
  health: <LocalHospitalIcon sx={{ fontSize: 16 }} />,
  shopping: <ShoppingCartIcon sx={{ fontSize: 16 }} />,
  nature: <ParkIcon sx={{ fontSize: 16 }} />,
};

const DISTANCE_CATEGORY_COLORS: Record<string, string> = {
  transport: "#3B82F6",
  education: "#F59E0B",
  health: "#EF4444",
  shopping: "#8B5CF6",
  nature: "#22C55E",
};

function ProgressRing({ completed, total }: { completed: number; total: number }) {
  const pct = total > 0 ? (completed / total) * 100 : 0;

  return (
    <Box sx={{ position: "relative", display: "inline-flex", mb: 2 }}>
      <CircularProgress
        variant="determinate"
        value={100}
        size={80}
        thickness={3}
        sx={{ color: "rgba(255,255,255,0.08)" }}
      />
      <CircularProgress
        variant="determinate"
        value={pct}
        size={80}
        thickness={3}
        sx={{
          position: "absolute",
          left: 0,
          color: "#60A5FA",
          transition: "all 0.6s cubic-bezier(0.4,0,0.2,1)",
        }}
      />
      <Box
        sx={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <motion.div
          key={completed}
          initial={{ scale: 1.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 400, damping: 25 }}
        >
          <Typography variant="h5" sx={{ fontWeight: 800, color: "#60A5FA", lineHeight: 1 }}>
            {completed}
          </Typography>
        </motion.div>
        <Typography variant="caption" sx={{ color: "text.secondary", ml: 0.25 }}>
          /{total}
        </Typography>
      </Box>
    </Box>
  );
}

function ShimmerCard() {
  return (
    <Box
      sx={{
        borderRadius: `${radius.md}px`,
        height: 72,
        background: "linear-gradient(90deg, rgba(255,255,255,0.03) 25%, rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.03) 75%)",
        backgroundSize: "200% 100%",
        "@keyframes shimmerSlide": {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
        animation: "shimmerSlide 2s ease-in-out infinite",
      }}
    />
  );
}

function SectionHeader({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5 }}>
      {icon}
      <Typography variant="subtitle2" sx={{ fontWeight: 700, fontSize: "0.85rem" }}>
        {title}
      </Typography>
    </Box>
  );
}

function PlacesSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<PlaceIcon sx={{ fontSize: 18, color: "#F59E0B" }} />}
        title={t("explore.nearbyPlaces")}
      />
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
        {data.items.map((place: any, i: number) => (
          <Box
            key={place.placeId ?? i}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 0.75,
              px: 1.25,
              py: 0.75,
              borderRadius: `${radius.sm}px`,
              bgcolor: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.08)",
              minWidth: 0,
              maxWidth: "100%",
            }}
          >
            <Typography sx={{ fontSize: "1rem", lineHeight: 1, flexShrink: 0 }}>
              {getPlaceEmoji(place.types)}
            </Typography>
            <Box sx={{ minWidth: 0 }}>
              <Typography
                variant="caption"
                sx={{
                  fontWeight: 600,
                  display: "block",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {place.name}
              </Typography>
              {place.rating != null && (
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.25 }}>
                  <StarIcon sx={{ fontSize: 12, color: "#F59E0B" }} />
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.65rem" }}>
                    {place.rating} ({place.userRatingsTotal})
                  </Typography>
                </Box>
              )}
            </Box>
          </Box>
        ))}
      </Box>
    </MotionBox>
  );
}


function WikidataSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  const facts = data.items[0];
  const rows: [string, string][] = [];
  if (facts.population) rows.push([t("explore.population"), Number(facts.population).toLocaleString()]);
  if (facts.areaSqKm) rows.push([t("explore.area"), `${Number(facts.areaSqKm).toLocaleString()} ${t("explore.sqKm")}`]);
  if (facts.elevation) rows.push([t("explore.elevation"), `${facts.elevation} ${t("explore.meters")}`]);
  if (facts.inception) {
    const year = facts.inception.slice(0, 4);
    if (year && year !== "0000") rows.push([t("explore.founded"), year]);
  }

  if (rows.length === 0) return null;

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<FactCheckOutlinedIcon sx={{ fontSize: 18, color: "#8B5CF6" }} />}
        title={t("explore.locationFacts")}
      />
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
        {rows.map(([label, value]) => (
          <Box
            key={label}
            sx={{
              px: 1.5,
              py: 1,
              borderRadius: `${radius.sm}px`,
              bgcolor: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.06)",
            }}
          >
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.65rem", display: "block" }}>
              {label}
            </Typography>
            <Typography variant="body2" sx={{ fontWeight: 700, fontSize: "0.85rem" }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>
      {facts.image && (
        <Box
          component="img"
          src={facts.image}
          alt={facts.label}
          sx={{
            width: "100%",
            height: 140,
            objectFit: "cover",
            borderRadius: `${radius.md}px`,
            mt: 1.5,
          }}
        />
      )}
    </MotionBox>
  );
}

function NominatimSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  const item = data.items[0];
  const addr = item.address ?? {};
  const parts = [
    addr.road,
    addr.neighbourhood,
    addr.suburb,
    addr.city ?? addr.town ?? addr.village,
    addr.county,
    addr.state,
  ].filter(Boolean);

  if (parts.length === 0) return null;

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<MapOutlinedIcon sx={{ fontSize: 18, color: "#22C55E" }} />}
        title={t("explore.addressContext")}
      />
      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
        {parts.map((part, i) => (
          <Typography key={i} variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>
            {part}
          </Typography>
        ))}
      </Box>
    </MotionBox>
  );
}

// ─── New sections ───────────────────────────────────────────────────────────

function DistancesSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  function formatDist(item: any): string {
    const meters = item.distance;
    if (meters != null) {
      if (meters < 1000) return `${Math.round(meters)} ${t("explore.meters")}`;
      return `${(meters / 1000).toFixed(1)} ${t("explore.km")}`;
    }
    return item.distanceFormatted ?? "";
  }

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<DirectionsTransitIcon sx={{ fontSize: 18, color: "#3B82F6" }} />}
        title={t("explore.distances")}
      />
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
        {data.items.map((item: any) => {
          const color = DISTANCE_CATEGORY_COLORS[item.category] ?? "#94A3B8";
          return (
            <Box
              key={item.category}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                px: 1.25,
                py: 1,
                borderRadius: `${radius.sm}px`,
                bgcolor: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.06)",
              }}
            >
              <Box sx={{ color, flexShrink: 0, display: "flex", alignItems: "center" }}>
                {DISTANCE_CATEGORY_ICONS[item.category] ?? <PlaceIcon sx={{ fontSize: 16 }} />}
              </Box>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 600,
                    display: "block",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontSize: "0.7rem",
                  }}
                >
                  {item.name}
                </Typography>
                <Typography variant="caption" sx={{ color, fontWeight: 700, fontSize: "0.7rem" }}>
                  {formatDist(item)}
                </Typography>
              </Box>
            </Box>
          );
        })}
      </Box>
    </MotionBox>
  );
}

function BuildingsSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  const info = data.items[0];
  if (!info.totalCount) return null;

  const typeCounts: Record<string, number> = info.typeCounts ?? {};
  const namedBuildings: any[] = info.namedBuildings ?? [];

  const BUILDING_TYPE_LABELS: Record<string, string> = {
    yes: t("explore.buildingGeneral"),
    residential: t("explore.buildingResidential"),
    commercial: t("explore.buildingCommercial"),
    industrial: t("explore.buildingIndustrial"),
    retail: t("explore.buildingRetail"),
    apartments: t("explore.buildingApartments"),
    house: t("explore.buildingHouse"),
    office: t("explore.buildingOffice"),
    school: t("explore.buildingSchool"),
    garage: t("explore.buildingGarage"),
  };

  const topTypes = Object.entries(typeCounts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6);

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<ApartmentIcon sx={{ fontSize: 18, color: "#F97316" }} />}
        title={t("explore.buildings")}
      />

      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5 }}>
        <Typography variant="h6" sx={{ fontWeight: 800, fontSize: "1.1rem", color: "#F97316" }}>
          {info.totalCount}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>
          {t("explore.buildingsInArea")}
        </Typography>
      </Box>

      {topTypes.length > 0 && (
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mb: 1.5 }}>
          {topTypes.map(([type, count]) => (
            <Chip
              key={type}
              size="small"
              label={`${BUILDING_TYPE_LABELS[type] ?? type}: ${count}`}
              variant="outlined"
              sx={{ fontSize: "0.7rem", height: 24 }}
            />
          ))}
        </Box>
      )}

      {namedBuildings.length > 0 && (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
          {namedBuildings.slice(0, 8).map((b: any, i: number) => (
            <Box
              key={i}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                px: 1,
                py: 0.5,
                borderRadius: `${radius.sm}px`,
                bgcolor: "rgba(255,255,255,0.04)",
              }}
            >
              <Typography sx={{ fontSize: "0.75rem", flexShrink: 0 }}>🏢</Typography>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="caption" sx={{ fontWeight: 600, display: "block", fontSize: "0.75rem" }}>
                  {b.name}
                </Typography>
                {(b.floors || b.address) && (
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.65rem" }}>
                    {[
                      b.floors ? `${b.floors} ${t("explore.floors")}` : null,
                      b.address,
                    ].filter(Boolean).join(" · ")}
                  </Typography>
                )}
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </MotionBox>
  );
}

function NearbyPlansSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  const STATUS_COLORS: Record<string, string> = {
    "אושרה": "#22C55E",
    "מאושרת": "#22C55E",
    "הפקדה": "#F59E0B",
    "תנאים": "#3B82F6",
  };

  function getStatusColor(status: string): string {
    for (const [key, color] of Object.entries(STATUS_COLORS)) {
      if (status.includes(key)) return color;
    }
    return "#94A3B8";
  }

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<LayersIcon sx={{ fontSize: 18, color: "#06B6D4" }} />}
        title={`${t("explore.nearbyPlans")} (${data.items.length})`}
      />
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
        {data.items.slice(0, 10).map((plan: any, i: number) => (
          <Box
            key={plan.pl_number ?? i}
            sx={{
              px: 1.25,
              py: 1,
              borderRadius: `${radius.sm}px`,
              bgcolor: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.06)",
            }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, fontSize: "0.75rem" }}>
                {plan.pl_number}
              </Typography>
              {plan.station_desc && (
                <Chip
                  size="small"
                  label={plan.station_desc}
                  sx={{
                    height: 18,
                    fontSize: "0.6rem",
                    fontWeight: 600,
                    bgcolor: `${getStatusColor(plan.station_desc)}20`,
                    color: getStatusColor(plan.station_desc),
                    border: `1px solid ${getStatusColor(plan.station_desc)}40`,
                  }}
                />
              )}
            </Box>
            {plan.pl_name && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{
                  display: "-webkit-box",
                  WebkitLineClamp: 1,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                  fontSize: "0.7rem",
                }}
              >
                {plan.pl_name}
              </Typography>
            )}
            {plan.pl_landuse_string && (
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.65rem", opacity: 0.7 }}>
                {plan.pl_landuse_string}
              </Typography>
            )}
          </Box>
        ))}
      </Box>
    </MotionBox>
  );
}

function DemographicsSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  const info = data.items[0];
  const rows: [string, string][] = [];

  if (info.population) rows.push([t("explore.population"), Number(info.population).toLocaleString()]);
  if (info.populationDensity) rows.push([t("explore.populationDensity"), `${Number(info.populationDensity).toLocaleString()}`]);
  if (info.area_km2) rows.push([t("explore.area"), `${Number(info.area_km2).toLocaleString()} ${t("explore.sqKm")}`]);
  if (info.households) rows.push([t("explore.households"), Number(info.households).toLocaleString()]);
  if (info.district) rows.push([t("explore.district"), info.district]);

  if (rows.length === 0) return null;

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<PeopleOutlineIcon sx={{ fontSize: 18, color: "#EC4899" }} />}
        title={t("explore.demographics")}
      />

      {info.cityName && (
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1, fontSize: "0.85rem" }}>
          {info.cityName}
        </Typography>
      )}

      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
        {rows.map(([label, value]) => (
          <Box
            key={label}
            sx={{
              px: 1.5,
              py: 1,
              borderRadius: `${radius.sm}px`,
              bgcolor: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.06)",
            }}
          >
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.65rem", display: "block" }}>
              {label}
            </Typography>
            <Typography variant="body2" sx={{ fontWeight: 700, fontSize: "0.85rem" }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>
    </MotionBox>
  );
}

function InfrastructureSection({ data }: { data: SourceData }) {
  const { t } = useTranslation();
  if (!data.items?.length) return null;

  const info = data.items[0];
  if (!info.cadastre && !info.rmi) return null;

  return (
    <MotionBox variants={staggerItem}>
      <SectionHeader
        icon={<AccountBalanceIcon sx={{ fontSize: 18, color: "#14B8A6" }} />}
        title={t("explore.infrastructure")}
      />
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
        {info.rmi?.overlaps && (
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1,
              px: 1.25,
              py: 1,
              borderRadius: `${radius.sm}px`,
              bgcolor: "rgba(14, 165, 233, 0.08)",
              border: "1px solid rgba(14, 165, 233, 0.2)",
            }}
          >
            <Typography sx={{ fontSize: "0.85rem" }}>🏛️</Typography>
            <Box>
              <Typography variant="caption" sx={{ fontWeight: 700, display: "block", fontSize: "0.75rem" }}>
                {t("explore.stateLand")}
              </Typography>
              {info.rmi.designations?.length > 0 && (
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.65rem" }}>
                  {info.rmi.designations.join(", ")}
                </Typography>
              )}
            </Box>
          </Box>
        )}

        {info.cadastre && (
          <Box
            sx={{
              px: 1.25,
              py: 1,
              borderRadius: `${radius.sm}px`,
              bgcolor: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.06)",
            }}
          >
            <Typography variant="caption" sx={{ fontWeight: 700, display: "block", fontSize: "0.75rem", mb: 0.5 }}>
              {t("explore.cadastreInfo")}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.7rem" }}>
              {info.cadastre.count} {t("explore.parcels")}
              {info.cadastre.gushNumbers?.length > 0 && (
                <>
                  {" · "}
                  {t("explore.gushNumbers")}: {info.cadastre.gushNumbers.join(", ")}
                </>
              )}
            </Typography>
          </Box>
        )}
      </Box>
    </MotionBox>
  );
}

// ─── Main component ─────────────────────────────────────────────────────────

const SOURCE_ORDER = [
  "wikidata", "distances", "buildings",
  "nearby_plans", "demographics", "infrastructure",
  "places", "nominatim",
] as const;

export default function ExplorePanel({ enrichState }: ExplorePanelProps) {
  const { t } = useTranslation();
  const { sources, completedCount, totalCount, isLoading } = enrichState;

  const noData = !isLoading && completedCount === 0;

  if (noData) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", py: 6 }}>
        <Typography variant="body2" color="text.secondary">
          {t("explore.noData")}
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      {isLoading && (
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", pt: 1 }}>
          <ProgressRing completed={completedCount} total={totalCount} />
          <Typography variant="caption" color="text.secondary">
            {t("explore.searching")}
          </Typography>
        </Box>
      )}

      <AnimatePresence>
        <MotionBox
          variants={staggerContainer}
          initial="hidden"
          animate="visible"
          sx={{ display: "flex", flexDirection: "column", gap: 3 }}
        >
          {SOURCE_ORDER.map((key) => {
            const data = sources[key];
            if (!data) {
              if (isLoading) {
                return <ShimmerCard key={key} />;
              }
              return null;
            }
            switch (key) {
              case "wikidata":
                return <WikidataSection key={key} data={data} />;
              case "distances":
                return <DistancesSection key={key} data={data} />;
              case "buildings":
                return <BuildingsSection key={key} data={data} />;
              case "nearby_plans":
                return <NearbyPlansSection key={key} data={data} />;
              case "demographics":
                return <DemographicsSection key={key} data={data} />;
              case "infrastructure":
                return <InfrastructureSection key={key} data={data} />;
              case "places":
                return <PlacesSection key={key} data={data} />;
              case "nominatim":
                return <NominatimSection key={key} data={data} />;
              default:
                return null;
            }
          })}
        </MotionBox>
      </AnimatePresence>

      {!isLoading && completedCount > 0 && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ textAlign: "center", opacity: 0.6, pb: 1 }}
        >
          {t("explore.dataNotice")}
        </Typography>
      )}
    </Box>
  );
}
