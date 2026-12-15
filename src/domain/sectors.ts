import type { Sector } from "./types";

// Datos de partida según el tipo de negocio (BUSINESS_SECTOR). Se mantienen los
// identificadores, duraciones y profesionales del seed para que la agenda de
// ejemplo siga siendo coherente; cambian nombres, descripciones y precios.
type ServicePreset = { name: string; description: string; price: number };
export type SectorPreset = {
  label: string;
  tagline: string;
  /** Ejemplo para el campo del nombre en la pantalla inicial. */
  example: string;
  services: Record<"fisio" | "osteo" | "masaje" | "podo", ServicePreset>;
  roles: Record<"laura" | "marta" | "carlos", string>;
};

export const SECTOR_PRESETS: Record<Sector, SectorPreset> = {
  clinica: {
    label: "Clínica",
    tagline: "Un espacio para sentirte mejor.",
    example: "Fisioterapia Núria",
    services: {
      fisio: {
        name: "Fisioterapia",
        description:
          "Recupera movimiento y bienestar con una sesión adaptada a ti.",
        price: 4200,
      },
      osteo: {
        name: "Osteopatía",
        description:
          "Una atención manual y global para ayudarte a sentirte mejor.",
        price: 4800,
      },
      masaje: {
        name: "Masaje terapéutico",
        description: "Un momento para aliviar tensiones y cuidar tu cuerpo.",
        price: 3200,
      },
      podo: {
        name: "Podología",
        description: "Cuida la salud y comodidad de tus pies, paso a paso.",
        price: 3800,
      },
    },
    roles: {
      laura: "Fisioterapia y osteopatía",
      marta: "Fisioterapia y masaje",
      carlos: "Podología",
    },
  },
  taller: {
    label: "Taller",
    tagline: "Tu coche, en buenas manos.",
    example: "Talleres Martínez",
    services: {
      fisio: {
        name: "Cambio de aceite y filtros",
        description:
          "Aceite, filtros y revisión de niveles en menos de una hora.",
        price: 8900,
      },
      osteo: {
        name: "Pre-ITV",
        description:
          "Revisamos todo lo que mira la ITV para que pases a la primera.",
        price: 4500,
      },
      masaje: {
        name: "Cambio de neumáticos",
        description: "Montaje, equilibrado y revisión de la presión.",
        price: 3500,
      },
      podo: {
        name: "Diagnosis electrónica",
        description:
          "Leemos las averías de la centralita y te explicamos qué pasa.",
        price: 4900,
      },
    },
    roles: {
      laura: "Mecánica general",
      marta: "Neumáticos y mantenimiento",
      carlos: "Electrónica del automóvil",
    },
  },
  peluqueria: {
    label: "Peluquería / estética",
    tagline: "Sal como te mereces.",
    example: "Estudio Bellesa",
    services: {
      fisio: {
        name: "Corte y peinado",
        description: "Lavado, corte y peinado a tu gusto.",
        price: 2800,
      },
      osteo: {
        name: "Color",
        description: "Tinte o mechas con productos de calidad.",
        price: 4500,
      },
      masaje: {
        name: "Corte de caballero",
        description: "Corte y repaso rápido, sin esperas.",
        price: 1500,
      },
      podo: {
        name: "Limpieza facial",
        description: "Limpieza profunda e hidratación de la piel.",
        price: 3900,
      },
    },
    roles: {
      laura: "Peluquería y color",
      marta: "Peluquería",
      carlos: "Estética",
    },
  },
  otro: {
    label: "Otro",
    tagline: "Reserva tu cita en un minuto.",
    example: "Estudio Mar",
    services: {
      fisio: {
        name: "Primera visita",
        description: "Nos cuentas qué necesitas y te proponemos un plan.",
        price: 4000,
      },
      osteo: {
        name: "Sesión completa",
        description:
          "Nuestro servicio principal, con todo el tiempo necesario.",
        price: 5000,
      },
      masaje: {
        name: "Consulta rápida",
        description: "Para dudas concretas o seguimientos cortos.",
        price: 2500,
      },
      podo: {
        name: "Revisión",
        description: "Seguimiento de tu caso y próximos pasos.",
        price: 3500,
      },
    },
    roles: {
      laura: "Responsable",
      marta: "Equipo",
      carlos: "Equipo",
    },
  },
};
