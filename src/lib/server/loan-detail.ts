import type { SessionUser } from '@/lib/server/app-session'
import { documentViewUrl } from '@/lib/server/document-access'
import { canAccessFundOwner } from '@/lib/server/fund-access'
import { createAdminClient } from '@/lib/server/admin'
import { selectActionAudits, type ActionAuditRow } from '@/lib/action-audit'

export type LoanRow = {
  id: string
  borrower_name: string
  fund_owner: string
  principal: number
  remaining_principal: number
  interest_rate: number
  notes: string | null
  status: 'active' | 'closed'
}

export type LoanTxnRow = {
  id: string
  type: string
  amount: number
  transaction_date: string
  slip_url: string | null
  note: string | null
}

export type LoanDetailData = {
  loan: LoanRow | null
  txns: LoanTxnRow[]
  audits: ActionAuditRow[]
}

export async function fetchLoanDetail(user: SessionUser, id: string): Promise<LoanDetailData | 'forbidden'> {
  const supabase = createAdminClient()

  const { data: loan, error: loanError } = await supabase
    .from('loans')
    .select('id, borrower_name, fund_owner, principal, remaining_principal, interest_rate, notes, status')
    .eq('id', id)
    .maybeSingle()

  if (loanError) throw loanError
  if (!loan) {
    return { loan: null, txns: [], audits: [] }
  }

  if (!canAccessFundOwner(user, loan.fund_owner)) return 'forbidden'

  const [
    { data: txns, error: txnError },
    { data: audits, error: auditsError },
  ] = await Promise.all([
    supabase
      .from('loan_transactions')
      .select('id, type, amount, transaction_date, slip_url, note')
      .eq('loan_id', id)
      .order('transaction_date'),
    selectActionAudits(supabase, 'loan', id),
  ])

  if (txnError || auditsError) throw txnError || auditsError

  return {
    loan,
    txns: (txns || []).map(txn => ({ ...txn, slip_url: documentViewUrl('loan-slip', txn.id, txn.slip_url) })),
    audits: audits || [],
  }
}
