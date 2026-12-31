type PawnPrincipal = {
  amount: number
  tx_status: string
  renewed_from_id: string | null
  renewal_principal_paid: number | null
}

export function pendingTopupPrincipal(pawn: PawnPrincipal) {
  const change = Number(pawn.renewal_principal_paid ?? 0)
  return pawn.tx_status === 'pending_transfer' && pawn.renewed_from_id && change < 0 ? -change : 0
}

export function summarizePawnPrincipal(pawns: PawnPrincipal[]) {
  let amount = 0
  let count = 0
  let pendingTopups = 0
  for (const pawn of pawns) {
    const pending = pendingTopupPrincipal(pawn)
    if (pending > 0) pendingTopups += pending
    if (pawn.tx_status === 'pending_transfer' && pending === 0) continue
    count++
    amount += Number(pawn.amount) - pending
  }
  return { amount, count, pendingTopups }
}
