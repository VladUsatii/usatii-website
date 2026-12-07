// Each guide describes a job outcome, using the labels of the live workspace.
const action = (label, text) => ({ label, text, kind: "action" });
const work = (text, label) => ({ text, label, kind: "work" });
const field = (label, text) => ({ label, text, kind: "field" });
const done = (text) => work(text);
const guide = (id, department, role, tab, title, summary, steps) => ({ id, department, role, tab, title, summary, steps });
export const OPERATIONAL_GUIDES = [
 guide("create-board", "Operations", "Administrator", "workflow", "Create a work board", "Organize software work in a new board.", [field("New board name", "Enter a descriptive name for the board."), action("Create board", "Create the board and verify its columns."), action("Add item", "Add a task and choose its status."), action("Save item", "Save the item and check its values in the table.")]),
 guide("write-script", "Sales", "Administrator", "sales-scripts", "Create a meeting script", "Prepare a reusable script and scoring guidance.", [action("Add script", "Open the script editor."), work("Enter a title and script, or upload a file and review the extracted text."), action("Save script", "Save and verify the script in the list.")]),
 guide("track-shift", "Operations", "Administrator", "time", "Record a shift", "Track time spent on software work.", [action("Clock in", "Start the shift when you begin work."), field("Shift note", "When your shift ends, summarize the work."), action("Clock out", "Finish the shift and check its duration.")]),
];
export function availableGuides(tabOptions, capabilities = {}) {
 const tabs = new Set(tabOptions.filter(tab => !tab.href).map(tab => tab.id));
 return OPERATIONAL_GUIDES.filter(guide => tabs.has(guide.tab) && (!capabilities.pages || capabilities.pages[guide.tab]?.view));
}
