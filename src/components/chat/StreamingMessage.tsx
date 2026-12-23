import { useMemo, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";

function parseBold(text: string, key: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(<strong key={`${key}-b${i++}`}>{m[1]}</strong>);
    last = re.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

interface StreamingMessageProps {
  text: string;
  streaming?: boolean;
}

export default function StreamingMessage({ text, streaming = false }: StreamingMessageProps) {
  const elements = useMemo(() => {
    const lines = text.split("\n");
    const result: ReactNode[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const bulletMatch = line.match(/^\s*\*\s+(.+)/);
      if (bulletMatch) {
        result.push(
          <Box key={i} component="li" sx={{ mr: 2, mb: 0.3 }}>
            {parseBold(bulletMatch[1], `l${i}`)}
          </Box>
        );
      } else if (line.trim() === "") {
        result.push(<Box key={i} sx={{ height: 6 }} />);
      } else {
        if (i > 0) result.push(<br key={`br${i}`} />);
        result.push(<span key={i}>{parseBold(line, `l${i}`)}</span>);
      }
    }
    return result;
  }, [text]);

  return (
    <Typography
      variant="body2"
      component="div"
      sx={{ lineHeight: 1.6, "& li": { listStyle: "disc", fontSize: "0.875rem" } }}
    >
      {elements}
      {streaming && (
        <Box
          component="span"
          sx={{
            display: "inline-block",
            width: 6,
            height: 14,
            bgcolor: "text.primary",
            borderRadius: 1,
            ml: 0.3,
            animation: "blink 1s step-end infinite",
            verticalAlign: "text-bottom",
            "@keyframes blink": {
              "0%, 100%": { opacity: 1 },
              "50%": { opacity: 0 },
            },
          }}
        />
      )}
    </Typography>
  );
}
