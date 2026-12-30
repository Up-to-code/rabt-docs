type RecordKey = { id: string; day: string; consented: true }
type Outcome = RecordKey & { visitIds?: string[]; assistance?: ("widget" | "agent" | "handoff" | "human")[] }
export function createRabt(config: { origin: string; key: string; local?: boolean }): {
  visit(input: RecordKey & { channel: string; campaign: string; placement: string; events?: Record<string, number> }): Promise<void>
  form(input: Outcome & { goal: "form_submitted" | "registration" | "lead" }): Promise<void>
  payment(input: Outcome & { status: "paid"; revenueMicros: number; currency: string }): Promise<void>
}
