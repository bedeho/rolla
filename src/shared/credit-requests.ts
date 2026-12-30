// What a request paid for by Rolla credit may contain. The credits server refuses anything else
// (server/src/app-requests.ts), so that its address and a session token, both of which can be read
// out of the app, are not a free general-purpose OpenAI endpoint. tests/credit-requests.test.ts
// checks that every prompt and tool the app sends is listed here.
//
// Add to these lists, never take away while a released version still sends an entry: a removed
// entry turns off free credit for everyone on that version. The server deploys from main, so a
// new prompt or tool works on credit once it is listed here and merged into main.

/** How the chat's prompt begins (analysis.ts): the server gives the chat a model of its own. */
export const CREDIT_CHAT_OPENING = 'You are Rolla, an analyst of BJJ instructionals.'
/** How the prompt of an instructional's flow chart begins (chart-agent/prompt.md): the server gives it a model of its own. */
export const CREDIT_CHART_OPENING = 'You are an agent that turns Brazilian jiu-jitsu instructional videos into flowcharts.'
/** How the prompt for a chat's title begins (analysis.ts). Titles, quizzes and chapters share the server's cheapest model. */
export const CREDIT_TITLE_OPENING = 'Return only a short 2-7 word BJJ analysis title.'

/**
 * How each of the app's system prompts begins. Only the opening is checked, so a prompt can be
 * reworded freely below its first sentence; changing the first sentence needs a new entry here.
 */
export const CREDIT_PROMPT_OPENINGS: readonly string[] = [
  // The chat (analysis.ts), alone or followed by an instructional's scope.
  CREDIT_CHAT_OPENING,
  // A chat's title.
  CREDIT_TITLE_OPENING,
  // Quizzes (quiz-service.ts).
  'You are the BJJ Quiz Architect.',
  // Questions while watching (watch-quiz-service.ts).
  'You write quick comprehension checks for someone watching a Brazilian jiu-jitsu instructional.',
  // Questions about stills while watching (picture-quiz.ts).
  'You choose moments of a Brazilian jiu-jitsu instructional to pause at, to ask the viewer what comes next.',
  'You write one multiple-choice question about a still picture from a Brazilian jiu-jitsu instructional',
  'You check a quiz question about a still picture from a Brazilian jiu-jitsu instructional',
  // Flow charts, as versions before the chart agent (0.3.18 and earlier) ask for them.
  'You turn Brazilian jiu-jitsu teaching into flow-chart data for Rolla.',
  // The flow chart of an instructional.
  CREDIT_CHART_OPENING,
  // Chapters for long videos (chapter-draft.ts).
  'You divide the transcript of a Brazilian jiu-jitsu instructional video into chapters',
  // Diagrams, as versions before flow charts asked for them.
  'You create evidence-backed BJJ diagrams as JSON only',
  'You gather the smallest useful transcript packet for a BJJ diagram request.'
]

/**
 * Requests that carry a video's whole transcript, by how their prompts begin. The server keeps what
 * these cost and how they ended, but never their text, their pictures or the answer.
 */
export const CREDIT_UNLOGGED_OPENINGS: readonly string[] = [
  'You divide the transcript of a Brazilian jiu-jitsu instructional video into chapters',
  CREDIT_CHART_OPENING
]

/** The names of the function tools the app gives the model. */
export const CREDIT_TOOL_NAMES: readonly string[] = [
  'list_instructionals', 'list_parts', 'search_transcript', 'read_transcript',
  'browse_storyboard', 'inspect_visual_range', 'annotate_still',
  'save_instructional_map', 'draw_flow_chart', 'search_store', 'read_store_product',
  'view_sheets', 'view_frames', 'save_notes'
]

/**
 * The kinds of item the app's requests carry in `input`: messages, and the model's own function
 * calls and reasoning sent back with their results. A message written without a type counts as
 * one. Others are refused, among them `configuration_update`, which would change the reasoning
 * effort the server set, and `additional_tools`, which would add tools the server never checked.
 */
export const CREDIT_INPUT_TYPES: readonly string[] = ['message', 'function_call', 'function_call_output', 'reasoning', 'item_reference']
