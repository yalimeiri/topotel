import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Box from "@mui/material/Box";
import Fab from "@mui/material/Fab";
import SwipeableDrawer from "@mui/material/SwipeableDrawer";
import Typography from "@mui/material/Typography";
import TextField from "@mui/material/TextField";
import IconButton from "@mui/material/IconButton";
import Chip from "@mui/material/Chip";
import Tooltip from "@mui/material/Tooltip";
import ChatIcon from "@mui/icons-material/Chat";
import CloseIcon from "@mui/icons-material/Close";
import MinimizeIcon from "@mui/icons-material/Remove";
import SendIcon from "@mui/icons-material/Send";
import MapIcon from "@mui/icons-material/Place";
import TimerIcon from "@mui/icons-material/Timer";
import FlightTakeoffIcon from "@mui/icons-material/FlightTakeoff";
import { AnimatePresence, motion } from "framer-motion";
import { BOTTOM_NAV_HEIGHT, FLOAT_MARGIN, glass, radius } from "../../theme";
import { fadeScale, scaleOnHover } from "../../motion";
import ToolTimeline, { type ToolStep } from "./ToolTimeline";
import { apiFetch } from "../../lib/apiClient";
import StreamingMessage from "./StreamingMessage";

const THINKING_TEXTS = [
  "סורק את מאגר התוכניות...",
  "מנתח נתוני תכנון...",
  "מחפש במסמכים רלוונטיים...",
  "מעבד את השאילתה...",
  "בודק ייעודי קרקע...",
  "מאתר תוכניות תואמות...",
  "חוצה מקורות מידע...",
  "מזהה דפוסי תכנון...",
];
const THINKING_CYCLE_MS = 2400;

function useRotatingThinkingText(active: boolean) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!active) return;
    const interval = setInterval(() => {
      setIndex((i) => (i + 1) % THINKING_TEXTS.length);
    }, THINKING_CYCLE_MS);
    return () => clearInterval(interval);
  }, [active]);

  return active ? THINKING_TEXTS[index] : null;
}

const MotionBox = motion.create(Box);

export interface ChatMapAction {
  type: "fly_to_plans" | "fly_to_city" | "highlight_only"
      | "open_plan" | "open_insights" | "open_pdf";
  planNumbers?: string[];
  cityName?: string;
  planNumber?: string;
}

export interface ChatContext {
  currentPlan?: {
    planNumber: string;
    planName: string | null;
    city: string | null;
    hasInsights: boolean;
    drawerOpen: boolean;
  };
  map: {
    centerLng: number;
    centerLat: number;
    zoom: number;
    visibleCities?: string[];
    visiblePlanCount?: number;
  };
  drawerMode: "plan" | "aggregated" | "stack" | "compare" | null;
  hasFocusedPlan: boolean;
}

interface ChatMetadata {
  latencyMs: number;
  toolCount: number;
  tokenUsage?: { prompt: number; response: number; total: number } | null;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  planNumbers?: string[];
  mapAction?: ChatMapAction | null;
  toolSteps?: ToolStep[];
  metadata?: ChatMetadata | null;
  mapActionLabel?: string | null;
  suggestions?: string[];
}

interface ChatBubbleProps {
  onMapAction: (action: ChatMapAction) => void;
  onPlanClick: (planNumber: string) => void;
  getChatContext?: () => ChatContext;
  isMobile?: boolean;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

const PANEL_WIDTH = 380;
const PANEL_HEIGHT = 520;

const CHAT_COLORS = {
  accent: "#0F172A",
  headerBg: glass.dark,
  userBubble: "#0F172A",
  assistantBg: "rgba(255,255,255,0.65)",
};

const MAP_ACTION_LABELS: Record<string, (planCount?: number, city?: string) => string> = {
  fly_to_plans: (n) => `מתמקד ב-${n ?? ""} תוכניות במפה`,
  fly_to_city: (_n, city) => `מתמקד ב${city ?? "עיר"} במפה`,
  highlight_only: (n) => `מדגיש ${n ?? ""} תוכניות במפה`,
  open_plan: () => "פותח את התוכנית",
  open_insights: () => "פותח ניתוח AI",
  open_pdf: () => "פותח מסמך PDF",
};

type ChatViewState = "closed" | "open" | "minimized";

export default function ChatBubble({ onMapAction, onPlanClick, getChatContext, isMobile = false, mobileOpen = false, onMobileClose }: ChatBubbleProps) {
  const [viewState, setViewState] = useState<ChatViewState>("closed");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [liveToolSteps, setLiveToolSteps] = useState<ToolStep[]>([]);
  const [liveText, setLiveText] = useState("");
  const thinkingLabel = useRotatingThinkingText(loading && !liveText);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading, liveText, liveToolSteps]);

  useEffect(() => {
    if (viewState === "open") setTimeout(() => inputRef.current?.focus(), 200);
  }, [viewState]);

  useEffect(() => {
    if (!loading && viewState === "open") inputRef.current?.focus();
  }, [loading, viewState]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || loading) return;

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", text };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);
    setLiveToolSteps([]);
    setLiveText("");

    const aId = `a-${Date.now()}`;
    requestAnimationFrame(() => inputRef.current?.focus());

    const history = messages.map((m) => ({ role: m.role, text: m.text }));

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await apiFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, history, context: getChatContext?.() }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error("Stream failed");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";
      let finalText = "";
      let planNumbers: string[] = [];
      let mapAction: ChatMapAction | null = null;
      let metadata: ChatMetadata | null = null;
      const toolSteps: ToolStep[] = [];
      let mapActionLabel: string | null = null;
      let suggestions: string[] = [];
      const uiActions: ChatMapAction[] = [];

      const processEvent = (eventType: string, dataStr: string) => {
        if (!eventType || !dataStr) return;
        try {
          const data = JSON.parse(dataStr);
          switch (eventType) {
            case "tool_start": {
              const step: ToolStep = {
                name: data.name,
                displayName: data.displayName,
                status: "running",
                args: data.args,
              };
              toolSteps.push(step);
              setLiveToolSteps([...toolSteps]);
              break;
            }
            case "tool_done": {
              const idx = toolSteps.findIndex(
                (s) => s.name === data.name && s.status === "running"
              );
              if (idx !== -1) {
                toolSteps[idx] = {
                  ...toolSteps[idx],
                  status: "done",
                  summary: data.summary,
                  durationMs: data.durationMs,
                };
                setLiveToolSteps([...toolSteps]);
              }
              break;
            }
            case "answer_chunk": {
              finalText += data.text;
              setLiveText(finalText);
              break;
            }
            case "answer": {
              finalText = data.text;
              setLiveText(finalText);
              break;
            }
            case "metadata": {
              planNumbers = data.planNumbers ?? [];
              mapAction = data.mapAction ?? null;
              suggestions = data.suggestions ?? [];
              metadata = {
                latencyMs: data.latencyMs,
                toolCount: data.toolCount,
                tokenUsage: data.tokenUsage,
              };
              if (mapAction) {
                const labelFn = MAP_ACTION_LABELS[mapAction.type];
                mapActionLabel = labelFn?.(
                  mapAction.planNumbers?.length,
                  mapAction.cityName
                ) ?? null;
              }
              break;
            }
            case "ui_action": {
              const action: ChatMapAction = {
                type: data.action as ChatMapAction["type"],
                planNumber: data.planNumber ?? undefined,
              };
              uiActions.push(action);
              break;
            }
            case "error": {
              finalText = data.message ?? "שגיאה בעיבוד הבקשה. נסה שוב.";
              setLiveText(finalText);
              break;
            }
          }
        } catch {
          // malformed JSON, skip
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // Process complete SSE messages (separated by double newline)
        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          const message = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);

          let eventType = "";
          let dataStr = "";
          for (const line of message.split("\n")) {
            if (line.startsWith("event: ")) {
              eventType = line.slice(7);
            } else if (line.startsWith("data: ")) {
              dataStr = line.slice(6);
            }
          }
          processEvent(eventType || currentEvent, dataStr);
          currentEvent = "";
        }

        // If buffer has an event line but no data yet, preserve it
        if (buffer.startsWith("event: ") && !buffer.includes("\n\n")) {
          const nlIdx = buffer.indexOf("\n");
          if (nlIdx !== -1 && !buffer.slice(nlIdx + 1).includes("\n")) {
            currentEvent = buffer.slice(7, nlIdx);
          }
        }
      }

      const assistantMsg: ChatMessage = {
        id: aId,
        role: "assistant",
        text: finalText,
        planNumbers,
        mapAction,
        toolSteps: toolSteps.length > 0 ? toolSteps : undefined,
        metadata,
        mapActionLabel,
        suggestions: suggestions.length > 0 ? suggestions : undefined,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      for (const ua of uiActions) onMapAction(ua);
      if (mapAction) onMapAction(mapAction);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setMessages((prev) => [
          ...prev,
          { id: aId, role: "assistant", text: "שגיאה בעיבוד הבקשה. נסה שוב." },
        ]);
      }
    } finally {
      setLoading(false);
      setLiveToolSteps([]);
      setLiveText("");
      abortRef.current = null;
    }
  }, [input, loading, messages, onMapAction, getChatContext]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  const handleSuggestionClick = useCallback((text: string) => {
    setInput(text);
    setTimeout(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(text.length, text.length);
      }
    }, 50);
  }, []);

  const chatHeader = (
    <Box
      sx={{
        backgroundColor: glass.dark,
        backdropFilter: glass.blur,
        color: "#fff",
        px: 2,
        py: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexShrink: 0,
        ...(isMobile ? { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg } : {}),
      }}
    >
      <Box>
        {!isMobile && (
          <IconButton size="small" onClick={() => setViewState("minimized")} sx={{ color: "rgba(255,255,255,0.7)" }}>
            <MinimizeIcon fontSize="small" />
          </IconButton>
        )}
        <IconButton
          size="small"
          onClick={() => {
            if (isMobile && onMobileClose) {
              onMobileClose();
            } else {
              setViewState("closed");
              setMessages([]);
            }
          }}
          sx={{ color: "rgba(255,255,255,0.7)" }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>
          עוזר תכנון
        </Typography>
        <ChatIcon fontSize="small" />
      </Box>
    </Box>
  );

  const chatMessages = (
    <Box
      sx={{
        flexGrow: 1,
        overflowY: "auto",
        p: 1.5,
        display: "flex",
        flexDirection: "column",
        gap: 1.5,
        bgcolor: "rgba(248, 250, 252, 0.6)",
        direction: "rtl",
      }}
    >
      {messages.length === 0 && !loading && (
        <Box sx={{ textAlign: "center", mt: 6, px: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            שלום! אני העוזר שלך לנתוני תכנון.
          </Typography>
          <Typography variant="caption" color="text.secondary">
            שאל אותי על תוכניות בנייה, ייעודי קרקע, זכויות בנייה ועוד.
          </Typography>
        </Box>
      )}

      {messages.map((msg) => (
        <Box key={msg.id}>
          <Box
            sx={{
              display: "flex",
              justifyContent: msg.role === "user" ? "flex-start" : "flex-end",
            }}
          >
            <Box sx={{ maxWidth: "85%", display: "flex", flexDirection: "column", gap: 0.5 }}>
              {msg.role === "assistant" && msg.toolSteps && msg.toolSteps.length > 0 && (
                <ToolTimeline steps={msg.toolSteps} />
              )}

              <Box
                sx={{
                  p: 1.5,
                  borderRadius: `${radius.md}px`,
                  bgcolor: msg.role === "user" ? CHAT_COLORS.userBubble : CHAT_COLORS.assistantBg,
                  color: msg.role === "user" ? "#fff" : "text.primary",
                  ...(msg.role === "user"
                    ? { borderTopRightRadius: 4 }
                    : { borderTopLeftRadius: 4 }),
                }}
              >
                {msg.role === "assistant" ? (
                  <StreamingMessage text={msg.text} />
                ) : (
                  <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
                    {msg.text}
                  </Typography>
                )}

                {msg.planNumbers && msg.planNumbers.length > 0 && (
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 1 }}>
                    {msg.planNumbers.slice(0, 8).map((pn) => (
                      <Chip
                        key={pn}
                        label={pn}
                        size="small"
                        icon={<MapIcon sx={{ fontSize: 14 }} />}
                        onClick={() => onPlanClick(pn)}
                        sx={{
                          fontSize: "0.7rem",
                          height: 24,
                          cursor: "pointer",
                          direction: "ltr",
                          bgcolor: "rgba(6, 182, 212, 0.1)",
                          color: CHAT_COLORS.accent,
                          fontWeight: 600,
                          "&:hover": { bgcolor: "rgba(6, 182, 212, 0.2)" },
                        }}
                      />
                    ))}
                    {msg.planNumbers.length > 8 && (
                      <Typography variant="caption" color="text.secondary" sx={{ alignSelf: "center" }}>
                        +{msg.planNumbers.length - 8} נוספות
                      </Typography>
                    )}
                  </Box>
                )}
              </Box>

              {msg.role === "assistant" && msg.mapActionLabel && (
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 0.5,
                    px: 1,
                    py: 0.25,
                    alignSelf: "flex-end",
                  }}
                >
                  <FlightTakeoffIcon sx={{ fontSize: 12, color: "primary.main" }} />
                  <Typography variant="caption" sx={{ fontSize: "0.65rem", color: "primary.main", fontWeight: 500 }}>
                    {msg.mapActionLabel}
                  </Typography>
                </Box>
              )}

              {msg.role === "assistant" && msg.metadata && (
                <MetadataFooter metadata={msg.metadata} />
              )}

              {msg.role === "assistant" && msg.suggestions && msg.suggestions.length > 0 && (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 0.5, alignSelf: "flex-end" }}>
                  {msg.suggestions.map((sug, i) => (
                    <Chip
                      key={i}
                      label={sug}
                      size="small"
                      variant="outlined"
                      onClick={() => handleSuggestionClick(sug)}
                      sx={{
                        fontSize: "0.68rem",
                        height: 22,
                        cursor: "pointer",
                        borderColor: "rgba(6, 182, 212, 0.3)",
                        color: "text.secondary",
                        "&:hover": {
                          bgcolor: "rgba(6, 182, 212, 0.08)",
                          borderColor: "rgba(6, 182, 212, 0.5)",
                        },
                      }}
                    />
                  ))}
                </Box>
              )}
            </Box>
          </Box>
        </Box>
      ))}

      {loading && (
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 0.5 }}>
          <Box sx={{ maxWidth: "85%" }}>
            <ToolTimeline steps={liveToolSteps} thinkingLabel={thinkingLabel} />
          </Box>

          {liveText && (
            <Box
              sx={{
                maxWidth: "85%",
                p: 1.5,
                borderRadius: `${radius.md}px`,
                borderTopLeftRadius: 4,
                bgcolor: CHAT_COLORS.assistantBg,
              }}
            >
              <StreamingMessage text={liveText} streaming />
            </Box>
          )}
        </Box>
      )}

      <div ref={messagesEndRef} />
    </Box>
  );

  const chatInput = (
    <Box
      sx={{
        p: 1,
        borderTop: "1px solid rgba(0,0,0,0.06)",
        display: "flex",
        gap: 1,
        alignItems: "center",
        bgcolor: "rgba(255,255,255,0.5)",
        flexShrink: 0,
        direction: "rtl",
      }}
    >
      <TextField
        inputRef={inputRef}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="שאל על תוכניות..."
        size="small"
        fullWidth
        disabled={loading}
        slotProps={{
          input: { sx: { fontSize: "0.85rem", direction: "rtl" } },
        }}
        sx={{
          "& .MuiOutlinedInput-root": {
            borderRadius: `${radius.xl}px`,
            bgcolor: "rgba(255,255,255,0.6)",
          },
        }}
      />
      <IconButton
        onClick={handleSend}
        disabled={!input.trim() || loading}
        size="small"
        sx={{
          bgcolor: CHAT_COLORS.accent,
          color: "#fff",
          borderRadius: `${radius.md}px`,
          "&:hover": { bgcolor: "#1E293B" },
          "&.Mui-disabled": { bgcolor: "#E2E8F0", color: "#94A3B8" },
          width: 36,
          height: 36,
        }}
      >
        <SendIcon fontSize="small" sx={{ transform: "scaleX(-1)" }} />
      </IconButton>
    </Box>
  );

  if (isMobile) {
    return (
      <SwipeableDrawer
        anchor="bottom"
        open={mobileOpen}
        onClose={() => onMobileClose?.()}
        onOpen={() => {}}
        disableSwipeToOpen
        PaperProps={{
          sx: {
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            height: "60vh",
            maxHeight: `calc(90vh - ${BOTTOM_NAV_HEIGHT}px)`,
            display: "flex",
            flexDirection: "column",
            backgroundColor: glass.light,
            backdropFilter: glass.blur,
            WebkitBackdropFilter: glass.blur,
          },
        }}
        ModalProps={{ keepMounted: true }}
        sx={{ zIndex: (t) => t.zIndex.drawer + 2 }}
      >
        {chatHeader}
        {chatMessages}
        {chatInput}
      </SwipeableDrawer>
    );
  }

  if (viewState === "minimized") {
    return (
      <Box
        onClick={() => setViewState("open")}
        sx={{
          position: "absolute",
          bottom: FLOAT_MARGIN,
          left: FLOAT_MARGIN,
          zIndex: 25,
          display: "flex",
          alignItems: "center",
          gap: 1,
          px: 1.5,
          py: 0.75,
          borderRadius: `${radius.md}px`,
          backgroundColor: glass.dark,
          backdropFilter: glass.blur,
          WebkitBackdropFilter: glass.blur,
          border: glass.borderDark,
          color: "#fff",
          cursor: "pointer",
          userSelect: "none",
          transition: "all 0.15s",
          boxShadow: glass.shadow,
          "&:hover": { bgcolor: "rgba(30,41,59,0.85)" },
        }}
      >
        <ChatIcon sx={{ fontSize: 18 }} />
        <Typography variant="caption" fontWeight={600} sx={{ lineHeight: 1 }}>
          עוזר תכנון
        </Typography>
        {messages.length > 0 && (
          <Box
            sx={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              bgcolor: "#3B82F6",
              flexShrink: 0,
            }}
          />
        )}
        <IconButton
          size="small"
          onClick={(e) => {
            e.stopPropagation();
            setViewState("closed");
            setMessages([]);
          }}
          sx={{
            color: "rgba(255,255,255,0.6)",
            p: 0.25,
            ml: 0.5,
            "&:hover": { color: "#fff" },
          }}
        >
          <CloseIcon sx={{ fontSize: 14 }} />
        </IconButton>
      </Box>
    );
  }

  if (viewState === "closed") {
    return (
      <Tooltip title="עוזר תכנון" placement="right">
        <Fab
          size="medium"
          onClick={() => setViewState("open")}
          component={motion.button}
          {...scaleOnHover}
          sx={{
            position: "absolute",
            bottom: FLOAT_MARGIN,
            left: FLOAT_MARGIN,
            zIndex: 25,
            backgroundColor: glass.dark,
            backdropFilter: glass.blur,
            WebkitBackdropFilter: glass.blur,
            color: "#fff",
            "&:hover": { bgcolor: "rgba(30,41,59,0.85)" },
            boxShadow: glass.shadow,
          }}
        >
          <ChatIcon />
        </Fab>
      </Tooltip>
    );
  }

  return (
    <AnimatePresence>
      {viewState === "open" && (
        <MotionBox
          key="chat-panel"
          variants={fadeScale}
          initial="hidden"
          animate="visible"
          exit="exit"
          sx={{
            position: "absolute",
            bottom: FLOAT_MARGIN,
            left: FLOAT_MARGIN,
            zIndex: 25,
            width: PANEL_WIDTH,
            height: PANEL_HEIGHT,
            display: "flex",
            flexDirection: "column",
            borderRadius: `${radius.lg}px`,
            overflow: "hidden",
            backgroundColor: glass.light,
            backdropFilter: glass.blur,
            WebkitBackdropFilter: glass.blur,
            border: glass.border,
            boxShadow: glass.shadowElevated,
          }}
        >
          {chatHeader}
          {chatMessages}
          {chatInput}
        </MotionBox>
      )}
    </AnimatePresence>
  );
}

function MetadataFooter({ metadata }: { metadata: ChatMetadata }) {
  const formattedLatency = useMemo(() => {
    if (metadata.latencyMs < 1000) return `${metadata.latencyMs}ms`;
    return `${(metadata.latencyMs / 1000).toFixed(1)}s`;
  }, [metadata.latencyMs]);

  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 0.3,
        px: 1,
        py: 0.25,
        alignSelf: "flex-end",
        opacity: 0.5,
      }}
    >
      <TimerIcon sx={{ fontSize: 11 }} />
      <Typography variant="caption" sx={{ fontSize: "0.6rem" }}>
        {formattedLatency}
      </Typography>
    </Box>
  );
}
