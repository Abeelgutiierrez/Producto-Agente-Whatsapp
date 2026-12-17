export const statuses = [
  "pendiente",
  "confirmada",
  "atendida",
  "cancelada",
  "no presentada",
] as const;
export type Status = (typeof statuses)[number];
export type Source = "WhatsApp" | "teléfono" | "presencial" | "web";
export interface Business {
  id: string;
  name: string;
  tagline: string;
  address: string;
  phone: string;
  primaryColor: string;
  timezone: string;
  minNoticeHours: number;
  maxAdvanceDays: number;
  bufferMinutes: number;
  slotStepMinutes: number;
  cancellationHours: number;
  confirmationText: string;
  reminderText: string;
  version: number;
}
export interface Service {
  id: string;
  name: string;
  description: string;
  duration: number;
  price: number;
  active: boolean;
  color: string;
}
export interface Professional {
  id: string;
  name: string;
  role: string;
  active: boolean;
  color: string;
}
export interface Assignment {
  id: string;
  serviceId: string;
  professionalId: string;
}
export interface Schedule {
  id: string;
  professionalId: string;
  weekday: number;
  startTime: string;
  endTime: string;
}
export interface Block {
  id: string;
  professionalId: string | null;
  start: string;
  end: string;
  reason: string;
}
export interface Client {
  id: string;
  name: string;
  phone: string;
  email: string;
  privacyConsent: boolean;
  communicationConsent: boolean;
  notes: string;
  createdAt: string;
  /** Datos personales anonimizados (derecho de supresión, RGPD). */
  anonymizedAt?: string;
}
export interface Booking {
  id: string;
  code: string;
  clientId: string;
  serviceId: string;
  professionalId: string;
  serviceName: string;
  start: string;
  end: string;
  duration: number;
  price: number;
  bufferMinutes: number;
  status: Status;
  source: Source;
  customerNote: string;
  internalNote: string;
  createdAt: string;
  version: number;
  /** Cuándo se puso en cola el recordatorio por WhatsApp. */
  reminderQueuedAt?: string;
}
export interface BookingEvent {
  id: string;
  bookingId: string;
  at: string;
  action: string;
  actor: string;
  before: string;
  after: string;
}
export interface Message {
  id: string;
  bookingId: string | null;
  clientId: string | null;
  at: string;
  kind: string;
  text: string;
  status: string;
}
export interface Operation {
  id: string;
  bookingId: string;
  fingerprint: string;
}
export const conversationStatuses = [
  "reservada",
  "cambio",
  "cancelacion",
  "consulta",
  "escalada",
  "resuelta",
] as const;
export type ConversationStatus = (typeof conversationStatuses)[number];
export interface ConversationMessage {
  from: "cliente" | "agente" | "negocio";
  text: string;
  at: string;
  /** Id del mensaje en WhatsApp (wamid): evita guardarlo dos veces. */
  waId?: string;
}
export interface Conversation {
  id: string;
  clientId: string;
  bookingId?: string;
  status: ConversationStatus;
  startedAt: string;
  updatedAt: string;
  /** Empezó fuera del horario de apertura. */
  outsideHours: boolean;
  /** El negocio ha tomado el control de la conversación. */
  takenOver: boolean;
  /** Pasó alguna vez por una persona (aunque ahora esté resuelta). */
  escalated?: boolean;
  messages: ConversationMessage[];
}
export interface WaitlistEntry {
  id: string;
  clientId: string;
  serviceId: string;
  createdAt: string;
  /** Último aviso simulado enviado (hueco liberado). */
  notifiedAt?: string;
}
export const sectors = ["clinica", "taller", "peluqueria", "otro"] as const;
export type Sector = (typeof sectors)[number];
export interface Meta {
  id: string;
  now: string;
  revision: number;
  /** El visitante ya ha elegido nombre y sector (o el negocio de prueba). */
  onboarded?: boolean;
  sector?: Sector;
  /** El visitante eligió empezar con la agenda vacía. */
  empty?: boolean;
  /** Versión del seed: si cambia, las sesiones antiguas se regeneran. */
  seedVersion?: number;
  /**
   * La integración con WhatsApp (n8n) está activa: los mensajes del panel se
   * ponen en la bandeja de salida en lugar de quedarse como simulados.
   */
  whatsapp?: boolean;
}
export interface State {
  business: Business;
  meta: Meta;
  services: Service[];
  professionals: Professional[];
  assignments: Assignment[];
  schedules: Schedule[];
  blocks: Block[];
  clients: Client[];
  bookings: Booking[];
  events: BookingEvent[];
  messages: Message[];
  operations: Operation[];
  conversations: Conversation[];
  waitlist: WaitlistEntry[];
  /** Mensajes pendientes de enviar por WhatsApp (los recoge n8n). */
  outbox: OutboxItem[];
}
export const outboxStatuses = ["pendiente", "enviado", "error"] as const;
export type OutboxStatus = (typeof outboxStatuses)[number];
export interface OutboxItem {
  id: string;
  clientId: string;
  /** Teléfono en formato internacional (+34600111222). */
  phone: string;
  name: string;
  text: string;
  /** Confirmación, Recordatorio, Respuesta del negocio, Lista de espera… */
  kind: string;
  bookingId?: string;
  conversationId?: string;
  /** Mensaje del historial del cliente al que corresponde (para su estado). */
  messageId?: string;
  createdAt: string;
  status: OutboxStatus;
  attempts: number;
  sentAt?: string;
  error?: string;
  /** Id que devuelve WhatsApp al enviar (wamid). */
  waId?: string;
  /** WhatsApp confirmó la entrega en el teléfono del cliente. */
  deliveredAt?: string;
  /** El cliente lo ha leído. */
  readAt?: string;
}
export interface Slot {
  start: string;
  end: string;
  professionalId: string;
}
export interface AvailabilityDay {
  date: string;
  slots: Slot[];
  reason: string;
}
export interface PublicConfig {
  business: Business;
  meta: Meta;
  services: Service[];
  professionals: Professional[];
}
export interface PublicBooking {
  id: string;
  code: string;
  serviceName: string;
  professionalName: string;
  start: string;
  end: string;
  duration: number;
  price: number;
  status: Status;
  version: number;
  serviceId: string;
  professionalId: string;
  clientName: string;
  phone: string;
  confirmation: string;
  reminder: string;
}
export interface Filters {
  from: string;
  to: string;
  professionalId?: string;
  serviceId?: string;
  status?: string;
}
