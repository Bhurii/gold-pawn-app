import 'server-only'

export function pawnTicketPilotEnabled(pawnId: string) {
  // The reviewed rollout keeps R2 uploads off in production builds.
  return process.env.NODE_ENV !== 'production' &&
    process.env.DOCUMENT_R2_READS_ENABLED === 'true' &&
    process.env.DOCUMENT_R2_PAWN_UPLOADS_ENABLED === 'true' &&
    Boolean(process.env.DOCUMENT_R2_PAWN_PILOT_IDS?.split(',').some(id => id.trim().toLowerCase() === pawnId.toLowerCase()))
}
