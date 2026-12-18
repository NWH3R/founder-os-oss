// One definition drives the database, server validation, forms, tables and exports.
// To add a field or a module, edit this file; new columns are created on next start.

const f = (name, label, type, extra = {}) => ({ name, label, type, ...extra });
const business = f("business_id", "Business", "business");
// A reference to a record of another module. `onDelete` says what happens to this record when that one is deleted.
const ref = (name, label, to, onDelete = "SET NULL") => f(name, label, "ref", { to, onDelete });

export const entities = {
  businesses: {
    title: "Portfolio", one: "business", order: "name",
    fields: [
      f("name", "Name", "text", { required: true }),
      f("stage", "Stage", "select", { options: ["Idea", "Research", "Building", "Launched", "Scaling", "Archived"], required: true }),
      f("description", "Description", "textarea", { list: false }),
    ],
  },
  transactions: {
    title: "Revenue & expenses", one: "transaction", order: "date DESC, id DESC",
    note: "Money actually received or spent. Profit and loss is calculated from these records only.",
    fields: [
      f("date", "Date", "date", { required: true }),
      business,
      f("kind", "Type", "select", { options: ["revenue", "expense"], required: true }),
      f("amount", "Amount", "money", { required: true }),
      f("category", "Category", "text"),
      f("note", "Note", "text"),
    ],
  },
  subscriptions: {
    title: "MRR & ARR", one: "subscription", order: "start_date DESC, id DESC",
    note: "Recurring contracts. Enter the monthly value (annual contracts: divide by 12). Does not create revenue entries.",
    fields: [
      f("customer", "Customer", "text", { required: true }),
      business,
      f("monthly", "Monthly value", "money", { required: true }),
      f("start_date", "Started", "date", { required: true }),
      f("end_date", "Ended", "date"),
    ],
  },
  goals: {
    title: "Financial goals", one: "goal", order: "due_date IS NULL, due_date",
    note: "MRR and profit goals track your records automatically. Custom goals use the current value you type.",
    fields: [
      f("title", "Goal", "text", { required: true }),
      business,
      f("metric", "Measured by", "select", { options: ["mrr", "revenue this year", "net profit this year", "custom"], required: true }),
      f("target", "Target", "money", { required: true }),
      f("current", "Current (custom only)", "money", { list: false }),
      f("due_date", "Due", "date"),
    ],
  },
  milestones: {
    title: "Milestones", one: "milestone", order: "status = 'done', due_date IS NULL, due_date",
    fields: [
      f("title", "Milestone", "text", { required: true }),
      business,
      f("due_date", "Due", "date"),
      f("status", "Status", "select", { options: ["planned", "in progress", "done", "dropped"], required: true }),
      f("note", "Note", "textarea", { list: false }),
    ],
  },
  tasks: {
    title: "Tasks", one: "task", order: "status = 'done', priority, due_date IS NULL, due_date",
    fields: [
      f("title", "Task", "text", { required: true }),
      business,
      f("priority", "Priority", "select", { options: ["P1", "P2", "P3"], required: true }),
      f("status", "Status", "select", { options: ["todo", "doing", "done"], required: true }),
      f("due_date", "Due", "date"),
    ],
  },
  ideas: {
    title: "Idea database", one: "idea", order: "score DESC, id DESC",
    fields: [
      f("name", "Idea", "text", { required: true }),
      f("status", "Status", "select", { options: ["new", "researching", "validating", "parked", "rejected"], required: true }),
      f("score", "Score (0-100)", "int", { max: 100 }),
      f("problem", "Problem", "textarea", { list: false }),
      f("evidence", "Evidence", "textarea", { list: false }),
      f("next_step", "Next step", "text"),
    ],
  },
  leads: {
    title: "Pipeline", one: "lead", order: "stage IN ('won','lost'), next_date IS NULL, next_date",
    fields: [
      f("name", "Contact", "text", { required: true }),
      f("company", "Company", "text"),
      business,
      f("stage", "Stage", "select", { options: ["lead", "contacted", "conversation", "trial", "proposal", "won", "lost"], required: true }),
      f("value", "Monthly value", "money"),
      f("next_step", "Next step", "text"),
      f("next_date", "Next date", "date"),
    ],
  },
  decisions: {
    title: "Decision journal", one: "decision", order: "date DESC, id DESC",
    fields: [
      f("date", "Date", "date", { required: true }),
      f("title", "Decision", "text", { required: true }),
      business,
      f("context", "Context and options", "textarea", { list: false }),
      f("expected", "Expected outcome", "textarea", { list: false }),
      f("review_date", "Review on", "date"),
      f("outcome", "What actually happened", "textarea", { list: false }),
    ],
  },
  reviews: {
    title: "Weekly reviews", one: "review", order: "week_of DESC, id DESC",
    fields: [
      f("week_of", "Week of", "date", { required: true }),
      f("rating", "Rating (1-5)", "int", { max: 5 }),
      f("wins", "Wins", "textarea"),
      f("problems", "Problems", "textarea", { list: false }),
      f("learned", "What I learned", "textarea", { list: false }),
      f("priorities", "Next week's priorities", "textarea"),
    ],
  },
  // CRM. Order matters: a module may only refer to modules above it.
  companies: {
    title: "Companies", one: "company", order: "name", display: "name",
    fields: [
      f("name", "Name", "text", { required: true }),
      f("status", "Status", "select", { options: ["prospect", "customer", "partner", "former customer", "not a fit"], required: true }),
      business,
      f("website", "Website", "text"),
      f("industry", "Industry", "text"),
      f("size", "Size", "select", { options: ["1-10", "11-50", "51-200", "201-1000", "1000+"] }),
      f("country", "Country", "text", { list: false }),
      f("note", "Note", "textarea", { list: false }),
    ],
  },
  contacts: {
    title: "Contacts", one: "contact", order: "name", display: "name",
    note: "Deleting a contact also deletes the activities logged against them. Set Outreach to 'do not contact' when someone opts out.",
    fields: [
      f("name", "Name", "text", { required: true }),
      ref("company_id", "Company", "companies"),
      f("role", "Role", "text"),
      f("email", "Email", "email", { unique: true }),
      f("phone", "Phone", "text", { list: false }),
      f("source", "Source", "select", { options: ["referral", "outbound", "inbound", "event", "community", "other"] }),
      f("outreach", "Outreach", "select", { options: ["ok", "do not contact"], required: true }),
      f("note", "Note", "textarea", { list: false }),
    ],
  },
  deals: {
    title: "Deals", one: "deal", order: "stage IN ('won','lost'), close_date IS NULL, close_date", display: "title",
    note: "Weighted forecast uses your probability, or the stage default when you leave it empty (lead 10%, qualified 25%, proposal 50%, negotiation 75%). Those defaults are guesses: set your own once you have history. A won deal does not create MRR or revenue; record those yourself.",
    fields: [
      f("title", "Deal", "text", { required: true }),
      ref("company_id", "Company", "companies"),
      ref("contact_id", "Contact", "contacts"),
      business,
      f("stage", "Stage", "select", { options: ["lead", "qualified", "proposal", "negotiation", "won", "lost"], required: true }),
      f("value", "Value", "money"),
      f("billing", "Billing", "select", { options: ["monthly", "one-off"], required: true }),
      f("probability", "Probability % (optional)", "int", { max: 100, list: false }),
      f("close_date", "Close date (expected, or actual when won/lost)", "date"),
      f("lost_reason", "Lost reason", "text", { list: false }),
      f("note", "Note", "textarea", { list: false }),
    ],
  },
  activities: {
    title: "Activities", one: "activity", order: "status = 'done', date DESC, id DESC",
    note: "Planned activities that are due appear as follow-ups on the CRM page and the dashboard.",
    fields: [
      f("date", "Date", "date", { required: true }),
      f("kind", "Type", "select", { options: ["call", "email", "meeting", "note", "follow-up"], required: true }),
      f("status", "Status", "select", { options: ["done", "planned"], required: true }),
      f("summary", "Summary", "text", { required: true }),
      ref("contact_id", "Contact", "contacts", "CASCADE"),
      ref("deal_id", "Deal", "deals"),
      f("detail", "Detail", "textarea", { list: false }),
    ],
  },
};
