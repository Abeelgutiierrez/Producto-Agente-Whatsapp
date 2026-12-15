"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  Booking,
  Client,
  Filters,
  PublicConfig,
  State,
  Status,
} from "@/domain/types";
import type { Segment } from "@/domain/insights";
import { dateLabel, dayKey, nextDay, timeLabel } from "@/domain/time";
import { api } from "@/lib/http";
import { Modal } from "../ui";
import { BookingFlow, type Editing } from "../booking-flow";
import { Settings } from "../settings";
import type { Section } from "../panel";
import { Agenda } from "./agenda";
import { ClientDrawer, Clients } from "./clients";
import { Conversations } from "./conversations";
import {
  BookingDetails,
  ExportDialog,
  MessageComposer,
  QuickBooking,
} from "./details";
import { Insights } from "./insights";
import {
  EmptyStart,
  FlashContext,
  PanelContext,
  type FlashKind,
  type PanelActions,
  type Prefill,
} from "./shared";
import { Today } from "./today";

export type { FlashKind };
type Props = {
  state: State;
  config: PublicConfig;
  section: Section;
  onSection: (s: Section) => void;
  refresh: (force?: boolean) => Promise<void>;
  notify: (text: string, undo?: () => void) => void;
  newBooking: () => void;
  recentWhatsApp?: string[];
  flash?: Record<string, FlashKind>;
};

export function Business({
  state,
  config,
  section,
  onSection,
  refresh,
  notify,
  newBooking,
  recentWhatsApp = [],
  flash = {},
}: Props) {
  const flashSet = useMemo(
    () => new Map(Object.entries(flash) as [string, FlashKind][]),
    [flash],
  );
  const today = dayKey(state.meta.now);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [segment, setSegment] = useState<Segment>("todos");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [exportKind, setExportKind] = useState<"bookings" | "clients" | null>(
    null,
  );
  const [filters, setFilters] = useState<Filters>({ from: today, to: today });
  const [message, setMessage] = useState<{
    bookingId: string | null;
    clientId: string | null;
    text: string;
    name: string;
  } | null>(null);
  const selected = state.bookings.find((b) => b.id === bookingId);
  const client = state.clients.find((c) => c.id === clientId);
  // Cambiar de sección cierra la ficha lateral.
  useEffect(() => {
    setClientId(null);
  }, [section]);
  const act = useCallback(
    async (b: Booking, status: Status, undo = false) => {
      try {
        const saved = await api<Booking>("admin", {
          action: "change",
          data: { id: b.id, version: b.version, status },
        });
        await refresh(true);
        notify(
          status === "cancelada"
            ? "Cita cancelada. El hueco vuelve a estar disponible."
            : status === "confirmada"
              ? "Cita confirmada."
              : "Asistencia registrada.",
          undo
            ? async () => {
                await api("admin", {
                  action: "change",
                  data: { id: b.id, version: saved.version, status: b.status },
                }).catch((e) => notify((e as Error).message));
                await refresh(true);
              }
            : undefined,
        );
      } catch (e) {
        notify((e as Error).message);
      }
    },
    [refresh, notify],
  );
  const actions: PanelActions = {
    openBooking: setBookingId,
    openClient: (id) => {
      setBookingId(null);
      setClientId(id);
    },
    openConversation: (id) => {
      setBookingId(null);
      setClientId(null);
      setConversationId(id);
      onSection("conversations");
    },
    goAgenda: (t = {}) => {
      const date = t.date || today;
      setFilters({
        from: date,
        to: date,
        serviceId: t.serviceId || "",
        status: t.status || "",
        professionalId: t.professionalId || "",
      });
      onSection("agenda");
    },
    goClients: (s = "todos") => {
      setSegment(s);
      onSection("clients");
    },
    goConversations: () => {
      setConversationId(null);
      onSection("conversations");
    },
    newBooking: (p) => {
      setBookingId(null);
      if (p) setPrefill(p);
      else newBooking();
    },
    act,
    admin: async <T,>(action: string, data: unknown, done?: string) => {
      try {
        const result = await api<T>("admin", { action, data });
        await refresh(true);
        if (done) notify(done);
        return result;
      } catch (e) {
        notify((e as Error).message);
        return undefined;
      }
    },
    notify,
    message: (b?: Booking, c?: Client) => {
      const person = c || state.clients.find((x) => x.id === b?.clientId);
      if (!person) return;
      setMessage({
        bookingId: b?.id || null,
        clientId: person.id,
        name: person.name,
        text: b
          ? `Hola ${person.name.split(" ")[0]} 👋 Te escribimos de ${state.business.name} sobre tu cita de ${b.serviceName} del ${dateLabel(b.start)} a las ${timeLabel(b.start)}. Tu localizador es ${b.code}.`
          : `Hola ${person.name.split(" ")[0]}, somos el equipo de ${state.business.name}. ¿En qué podemos ayudarte?`,
      });
    },
    refresh: () => refresh(true),
    tryChat: () => window.open("/", "_blank", "noopener"),
  };
  const conversationOf = selected
    ? state.conversations.find((c) => c.bookingId === selected.id)
    : undefined;
  function reschedule(id: string) {
    const b = state.bookings.find((x) => x.id === id);
    if (!b) return;
    setBookingId(id);
    setEditing({
      ...b,
      phone: state.clients.find((c) => c.id === b.clientId)!.phone,
    });
  }
  return (
    <PanelContext.Provider value={{ state, actions }}>
      <FlashContext.Provider value={flashSet}>
        <div className={`panel-section section-${section}`}>
          {section !== "settings" && section !== "today" && <EmptyStart />}
          {section === "today" && <Today recentWhatsApp={recentWhatsApp} />}
          {section === "conversations" && (
            <Conversations
              selected={conversationId}
              onSelect={setConversationId}
            />
          )}
          {section === "agenda" && (
            <Agenda
              filters={filters}
              setFilters={setFilters}
              onExport={() => setExportKind("bookings")}
              onReschedule={reschedule}
            />
          )}
          {section === "clients" && (
            <Clients
              segment={segment}
              setSegment={setSegment}
              onExport={() => {
                setFilters({
                  from: nextDay(today, -126),
                  to: nextDay(today, 42),
                });
                setExportKind("clients");
              }}
            />
          )}
          {section === "insights" && <Insights />}
          {section === "settings" && (
            <Settings
              key={`${state.business.version}-${state.bookings.length === 0}`}
              state={state}
              refresh={refresh}
              notify={notify}
            />
          )}
        </div>
        {client && (
          <ClientDrawer
            key={client.id}
            client={client}
            onClose={() => setClientId(null)}
          />
        )}
        <Modal
          open={Boolean(selected) && !editing}
          onClose={() => setBookingId(null)}
          title="Detalle de la cita"
          description={
            selected
              ? `${selected.code} · ${selected.source === "WhatsApp" ? "Reservada por el agente de WhatsApp" : `Reserva por ${selected.source}`}`
              : ""
          }
          wide
        >
          {selected && (
            <BookingDetails
              key={selected.id}
              state={state}
              booking={selected}
              refresh={refresh}
              notify={notify}
              onEdit={() => reschedule(selected.id)}
              onClient={() => actions.openClient(selected.clientId)}
              onMessage={() => actions.message(selected)}
              onConversation={
                conversationOf
                  ? () => actions.openConversation(conversationOf.id)
                  : undefined
              }
              act={act}
            />
          )}
        </Modal>
        <Modal
          open={Boolean(selected) && Boolean(editing)}
          onClose={() => setEditing(null)}
          title="Reprogramar cita"
          description="La cita original se conserva hasta guardar una nueva hora."
          wide
        >
          {selected && editing && (
            <BookingFlow
              config={config}
              adminState={state}
              editing={editing}
              onExit={() => setEditing(null)}
              onComplete={() => {
                setEditing(null);
                refresh(true);
                notify("Cita reprogramada. La hora anterior queda libre.");
              }}
            />
          )}
        </Modal>
        <Modal
          open={Boolean(prefill)}
          onClose={() => setPrefill(null)}
          title="Nueva cita"
          description={
            prefill?.start
              ? `${dateLabel(prefill.start, "EEEE d 'de' MMMM")} a las ${timeLabel(prefill.start)}`
              : "Para una reserva por teléfono o en persona."
          }
          wide
        >
          {prefill && (
            <QuickBooking prefill={prefill} onDone={() => setPrefill(null)} />
          )}
        </Modal>
        <Modal
          open={Boolean(exportKind)}
          onClose={() => setExportKind(null)}
          title={
            exportKind === "clients" ? "Exportar clientes" : "Exportar citas"
          }
          description="Elige qué necesitas llevar a Excel. Las notas internas no se incluyen."
          wide
        >
          {exportKind && (
            <ExportDialog
              state={state}
              kind={exportKind}
              initial={filters}
              notify={notify}
            />
          )}
        </Modal>
        <Modal
          open={Boolean(message)}
          onClose={() => setMessage(null)}
          title="Preparar WhatsApp"
          description={`Para ${message?.name || ""} · ${state.meta.whatsapp ? "Se enviará por WhatsApp." : "Simulación sin envío real."}`}
        >
          {message && (
            <MessageComposer
              value={message.text}
              onSave={async (text) => {
                await api("admin", {
                  action: "message",
                  data: {
                    bookingId: message.bookingId,
                    clientId: message.clientId,
                    kind: "Mensaje de atención",
                    text,
                  },
                });
                await refresh(true);
                setMessage(null);
                notify(
                  state.meta.whatsapp
                    ? "Mensaje en cola. Se enviará por WhatsApp en unos segundos."
                    : "Mensaje registrado como simulación. No se ha enviado.",
                );
              }}
              notify={notify}
            />
          )}
        </Modal>
      </FlashContext.Provider>
    </PanelContext.Provider>
  );
}
