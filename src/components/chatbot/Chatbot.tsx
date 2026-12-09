import { SendHorizontal, Star, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { HOTEL_CONTACT } from "@/data/contact";
import "./chatbot.css";

type ChatMessage = {
  id: number;
  sender: "user" | "assistant";
  text: string;
};

const initialMessages: ChatMessage[] = [
  {
    id: 1,
    sender: "assistant",
    text: "Welcome to Hotel PNS Nakshatra.\nAsk me about rooms, dining, banquet halls, directions, check-in timings, or direct reservations.",
  },
];

function buildConciergeReply(query: string): string {
  const normalized = query.toLowerCase();
  if (/(book|reserv|room|suite|stay|rate|price|availab|tariff)/u.test(normalized)) {
    return `You can browse live room availability and request a stay on the Rooms page (/rooms) or via the "Book your stay" button.\nFor direct reservations, call ${HOTEL_CONTACT.reservationsPhone} or email ${HOTEL_CONTACT.email}.`;
  }
  if (/(din|food|restaur|vrindavan|cloud\s*9|clinq|bar|lounge|menu|breakfast|veg)/u.test(normalized)) {
    return `We have three dining venues on site (/dining):\n• Vrindavan (Veg fine dining): ${HOTEL_CONTACT.restaurants.vrindavan.phone}\n• Cloud 9 (Rooftop restaurant): ${HOTEL_CONTACT.restaurants.cloud9.phone}\n• Clinq (Bar & lounge): ${HOTEL_CONTACT.restaurants.clinq.phone}`;
  }
  if (/(banquet|hall|wedding|event|conference|meeting|party|celebrat)/u.test(normalized)) {
    return `Our banquet spaces host conferences, receptions, and family celebrations. Visit /banquet to view halls and submit an event enquiry, or call ${HOTEL_CONTACT.reservationsPhone}.`;
  }
  if (/(address|locat|where|map|direction|vellore|cmc|vit|temple|distance)/u.test(normalized)) {
    return `We are located at ${HOTEL_CONTACT.fullAddress}.\nGoogle Maps: ${HOTEL_CONTACT.mapsShareUrl}`;
  }
  if (/(check[\s-]*in|check[\s-]*out|time|hour|late|early|policy|cancel|refund)/u.test(normalized)) {
    return `Check-in, check-out, and cancellation terms vary by rate plan and are displayed when quoting your room. For early check-in or late check-out requests, please call ${HOTEL_CONTACT.landlinePrimary} or ${HOTEL_CONTACT.reservationsPhone}.`;
  }
  if (/(contact|phone|call|email|whatsapp|number|help|front\s*desk)/u.test(normalized)) {
    return `You can reach Hotel PNS Nakshatra anytime:\n• Reservations / WhatsApp: ${HOTEL_CONTACT.reservationsPhone}\n• Front Desk: ${HOTEL_CONTACT.landlinePrimary} / ${HOTEL_CONTACT.landlineSecondary}\n• Email: ${HOTEL_CONTACT.email}`;
  }
  return `Thank you for messaging Hotel PNS Nakshatra. I can share details on rooms, dining, banquet halls, directions, check-in policies, or contact info — or call our desk directly at ${HOTEL_CONTACT.reservationsPhone}.`;
}

export function Chatbot() {
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const nextIdRef = useRef(2);
  const replyTimersRef = useRef<number[]>([]);
  const messageListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = messageListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, isOpen]);

  useEffect(() => {
    return () => {
      for (const timer of replyTimersRef.current) {
        window.clearTimeout(timer);
      }
      replyTimersRef.current = [];
    };
  }, []);

  const handleClose = () => {
    setIsOpen(false);
  };

  const handleOpen = () => {
    setIsOpen(true);
  };

  const handleSendMessage = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) return;

    const userId = nextIdRef.current++;
    const replyText = buildConciergeReply(trimmed);
    const userMessage: ChatMessage = {
      id: userId,
      sender: "user",
      text: trimmed,
    };

    setMessages((current) => [...current, userMessage]);
    setInputValue("");

    const timer = window.setTimeout(() => {
      replyTimersRef.current = replyTimersRef.current.filter((id) => id !== timer);
      const replyId = nextIdRef.current++;
      setMessages((current) => [
        ...current,
        {
          id: replyId,
          sender: "assistant",
          text: replyText,
        },
      ]);
    }, 260);
    replyTimersRef.current.push(timer);
  };

  return (
    <div className="chatbot-shell">
      {isOpen ? (
        <div
          className="chatbot-window is-open"
          role="dialog"
          aria-modal="false"
          aria-label="Nakshatra Assistant chat"
        >
          <div className="chatbot-header">
            <div className="chatbot-brand">
              <span className="chatbot-brand-badge" aria-hidden="true">
                <Star className="size-3.5 fill-current" />
              </span>
              <p className="chatbot-title">Nakshatra Assistant</p>
            </div>

            <button
              type="button"
              aria-label="Close chatbot"
              className="chatbot-close"
              onClick={handleClose}
            >
              <X className="size-4" />
            </button>
          </div>

          <div
            ref={messageListRef}
            data-lenis-prevent
            className="chatbot-messages"
            aria-live="polite"
          >
            {messages.map((message) => (
              <div key={message.id} className={`chatbot-message ${message.sender}`}>
                <div className="chatbot-bubble">{message.text}</div>
              </div>
            ))}
          </div>

          <form
            className="chatbot-form"
            onSubmit={(event) => {
              event.preventDefault();
              handleSendMessage();
            }}
          >
            <input
              aria-label="Type your message"
              className="chatbot-input"
              placeholder="Ask about rooms, dining, banquets..."
              value={inputValue}
              maxLength={400}
              onChange={(event) => setInputValue(event.target.value)}
            />

            <button type="submit" aria-label="Send message" className="chatbot-send">
              <SendHorizontal className="size-4" />
            </button>
          </form>
        </div>
      ) : (
        <button
          type="button"
          aria-label="Open chatbot"
          className="chatbot-toggle"
          onClick={handleOpen}
          title="Open concierge assistant"
        >
          <Star className="chatbot-star fill-current" />
        </button>
      )}
    </div>
  );
}
