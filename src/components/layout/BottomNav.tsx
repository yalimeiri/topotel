import Box from "@mui/material/Box";
import BottomNavigation from "@mui/material/BottomNavigation";
import BottomNavigationAction from "@mui/material/BottomNavigationAction";
import MapIcon from "@mui/icons-material/Map";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import ChatIcon from "@mui/icons-material/Chat";
import { useNavigate, useLocation } from "react-router-dom";
import { BOTTOM_NAV_HEIGHT, FLOAT_MARGIN, glass, radius } from "../../theme";
import { useTranslation } from "../../i18n";

interface BottomNavProps {
  onChatToggle: () => void;
  chatOpen: boolean;
}

export default function BottomNav({ onChatToggle, chatOpen }: BottomNavProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();

  const currentValue = chatOpen ? "chat" : location.pathname === "/library" ? "library" : "map";

  const handleChange = (_: React.SyntheticEvent, newValue: string) => {
    if (newValue === "chat") {
      onChatToggle();
    } else if (newValue === "map") {
      if (location.pathname !== "/") navigate("/");
    } else if (newValue === "library") {
      if (location.pathname !== "/library") navigate("/library");
    }
  };

  return (
    <Box
      sx={{
        position: "fixed",
        bottom: FLOAT_MARGIN,
        left: FLOAT_MARGIN,
        right: FLOAT_MARGIN,
        zIndex: (t) => t.zIndex.drawer + 1,
        backgroundColor: glass.dark,
        backdropFilter: glass.blur,
        WebkitBackdropFilter: glass.blur,
        border: glass.borderDark,
        borderRadius: `${radius.xl}px`,
        boxShadow: glass.shadow,
        overflow: "hidden",
      }}
    >
      <BottomNavigation
        value={currentValue}
        onChange={handleChange}
        showLabels
        sx={{
          height: BOTTOM_NAV_HEIGHT,
          direction: "ltr",
          bgcolor: "transparent",
          "& .MuiBottomNavigationAction-root": {
            color: "rgba(255,255,255,0.55)",
            minWidth: 0,
            "&.Mui-selected": {
              color: "#fff",
            },
          },
          "& .MuiBottomNavigationAction-label": {
            fontSize: "0.68rem",
            fontWeight: 600,
            "&.Mui-selected": {
              fontSize: "0.68rem",
            },
          },
        }}
      >
        <BottomNavigationAction label={t("nav.map")} value="map" icon={<MapIcon />} />
        <BottomNavigationAction label={t("nav.library")} value="library" icon={<FolderOpenIcon />} />
        <BottomNavigationAction label={t("nav.chat")} value="chat" icon={<ChatIcon />} />
      </BottomNavigation>
    </Box>
  );
}
