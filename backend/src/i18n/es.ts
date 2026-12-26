// Spanish versions of some notification messages. Any message missing here is sent in English.
import type { LocaleCopy } from './locale.js';

export const es: LocaleCopy = {
  email: {
    operatorNotice: {
      contactUsSubject: 'CollectivvsA: una conversación de Contacto está esperando',
      contactUsText: 'Una persona integrante escribió en Contacto, y la conversación está esperando una respuesta.',
      professionalSubject: 'CollectivvsA: una persona integrante espera tu respuesta',
      professionalText: 'Una persona integrante escribió a las personas organizadoras laborales, y la conversación está esperando una respuesta.',
      professionalSummaryText: (waiting: number, begun: number) =>
        `Conversaciones con integrantes: ${waiting} esperando respuesta, ${begun} ${begun === 1 ? 'nueva' : 'nuevas'} en las últimas 24 horas.`,
      professionalOpen: 'Abre la consola para verlo.',
      professionalOpenAt: (url: string) => `Abre la consola para verlo: ${url}`,
      reportSubject: 'CollectivvsA: se denunció una publicación',
      reportText: 'Se denunció una publicación y está esperando en la cola de denuncias.',
      summarySubject: 'CollectivvsA: tu resumen diario',
      summaryText: (contactWaiting: number, contactNew: number, reportsOpen: number, reportsNew: number) =>
        `Contacto: ${contactWaiting} esperando respuesta, ${contactNew} ${contactNew === 1 ? 'nueva' : 'nuevas'} en las últimas 24 horas.
Publicaciones denunciadas: ${reportsOpen} ${reportsOpen === 1 ? 'abierta' : 'abiertas'}, ${reportsNew} ${reportsNew === 1 ? 'nueva' : 'nuevas'} en las últimas 24 horas.`,
      open: 'Abre la consola para verlo.',
      openAt: (url: string) => `Abre la consola para verlo: ${url}`,
      footer: 'Elegiste estos correos en la configuración de la consola, donde puedes cambiarlos o desactivarlos.',
    },
    seatRequested: {
      subject: 'Alguien pidió asumir tu rol',
      text: (windowDays: number) =>
        `Una persona de la co-organización pidió pasar a ser quien organiza tu iniciativa en CollectivvsA. No cambia nada a menos que una segunda persona de la co-organización esté de acuerdo, y aun así tienes ${windowDays} días para detenerlo.

Abre la aplicación para ver quién lo pidió. Si no esperabas esto, inicia sesión con tu clave de organización: la solicitud aparece arriba en tu panel, con un botón para detenerla. Si perdiste tu clave y quieres que otra persona se haga cargo, no tienes que hacer nada.`,
    },
    seatApproved: {
      subject: 'Se aprobó una solicitud para asumir tu rol',
      text: (when: string | null) =>
        `Una segunda persona de la co-organización estuvo de acuerdo con la solicitud para pasar a ser quien organiza tu iniciativa en CollectivvsA. ${
          when === null
            ? 'Su período de espera está en pausa por ahora, así que todavía no puede hacerse efectiva. La aplicación muestra los detalles.'
            : `Si nadie la detiene, la persona que la pidió pasa a ser quien organiza el ${when}. La aplicación muestra la hora exacta.`
        }

Para detenerla, abre la aplicación e inicia sesión con tu clave de organización. La solicitud aparece arriba en tu panel, con un botón para detenerla. Si perdiste tu clave y quieres que esto pase, no tienes que hacer nada.`,
    },
  },
  push: {
    testTitle: 'Las notificaciones funcionan',
    testBody:
      'Esta es la prueba que pediste. Los avisos reales dicen solo qué tipo de cosa pasó, nunca los detalles.',
    seatRequestedBody:
      'Una persona de la co-organización pidió pasar a ser quien organiza. Abre la aplicación para ver la solicitud y detenerla si no la esperabas.',
    seatApprovedBody: (when: string | null) =>
      when === null
        ? 'Se aprobó una solicitud para pasar a ser quien organiza. Abre la aplicación para verla y detenerla si no la esperabas.'
        : `Se aprobó una solicitud para pasar a ser quien organiza y puede hacerse efectiva el ${when}. Abre la aplicación para detenerla si no la esperabas.`,
  },
  digest: {
    update:
      'Se publicó una nueva actualización en tu iniciativa. Abre la aplicación para verla.',
    poll: 'Se publicó una nueva encuesta en tu iniciativa. Abre la aplicación para responder.',
    unionDriveStarted: 'Se abrieron las adhesiones para un sindicato en tu iniciativa. Abre la aplicación para saber más y sumar tu apoyo.',
    codeJoinBurst: 'En la última hora se unió a tu iniciativa un número inusual de personas. Abre la aplicación si no lo esperabas.',
    keyWaiting: 'Una persona nueva en tu iniciativa está esperando para leer sus mensajes. Abre la aplicación para pasarle la clave.',
    memberNoticeTeam: 'Hay algo nuevo para ti en tu iniciativa. Abre la aplicación para verlo.',
    memberNoticeKeyArrived: 'Ya puedes leer los mensajes de tu iniciativa. Abre la aplicación para verlos.',
    closureInactivity:
      'Tu iniciativa se está cerrando automáticamente porque lleva un tiempo sin actividad. Su contenido y sus contactos se borrarán. Gracias por participar.',
    emailFooter: 'Elegiste recibir estos avisos. Puedes desactivarlos en la aplicación cuando quieras.',
  },
  support: {
    postWithheld: (reference: string, retentionDays: number, complainantNotice?: string) =>
      [
        'Se ha deshabilitado el acceso a una de tus publicaciones mientras se revisa un reclamo de '
          + 'derechos de autor sobre ella. Nadie puede leerla, tú tampoco. No se ha eliminado.',
        `Referencia: ${reference}`,
        'Si crees que esto ocurrió por error o porque se identificó el material equivocado, puedes '
          + 'enviar una contranotificación a nuestro Agente de Derechos de Autor. Su dirección está en '
          + 'la sección 14 de los Términos de Servicio. Cita la referencia de arriba para que puedan '
          + 'vincularla con la publicación correcta.',
        'Lee esa sección antes de decidir. Una contranotificación es un documento legal presentado '
          + 'bajo juramento y no es anónima: debe incluir tu nombre, tu dirección y tu número de '
          + 'teléfono, y la ley nos obliga a enviar una copia a la persona que presentó el reclamo. '
          + 'Esta aplicación está diseñada para no conservar ninguno de esos datos, y presentarla los '
          + 'revelaría todos.',
        `No estás obligado a presentarla. Si no haces nada, la publicación sigue inaccesible y se `
          + `elimina después de ${retentionDays} días.`,
        'Puedes responder aquí si tienes preguntas.',
        ...(complainantNotice
          ? ['Esta es la notificación que recibimos, completa:', complainantNotice]
          : []),
      ].join('\n\n'),
  },
};
