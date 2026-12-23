import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import FindInPageOutlinedIcon from "@mui/icons-material/FindInPageOutlined";
import type { SourceRef } from "../../contexts/SourceRefsContext";

interface SourceRefIconProps {
  sourceRef: SourceRef;
  onClick: (ref: SourceRef) => void;
}

export default function SourceRefIcon({ sourceRef, onClick }: SourceRefIconProps) {
  const tooltipText = sourceRef.quote.length > 60
    ? `${sourceRef.quote.slice(0, 57)}...`
    : sourceRef.quote;

  return (
    <Tooltip
      title={`עמ׳ ${sourceRef.page} · ${tooltipText}`}
      placement="top"
      arrow
    >
      <IconButton
        size="small"
        onClick={(e) => {
          e.stopPropagation();
          onClick(sourceRef);
        }}
        sx={{
          p: 0.25,
          ml: 0.5,
          color: "text.secondary",
          opacity: 0.6,
          "&:hover": { opacity: 1, color: "primary.main" },
          transition: "opacity 0.2s, color 0.2s",
        }}
      >
        <FindInPageOutlinedIcon sx={{ fontSize: 15 }} />
      </IconButton>
    </Tooltip>
  );
}
