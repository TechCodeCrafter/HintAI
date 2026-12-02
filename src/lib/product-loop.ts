/**
 * The loop the product is judged by: a question is heard on a call, and a
 * second screen shows a line from the loaded files with its citation, or
 * stays silent.
 *
 * These lines are shown where a screen is empty and waiting, so the first
 * thing a person reads is what the product does and what it does not. It
 * answers from statements in the files. It is not a way to chat with a repo:
 * nothing here may promise to explain code or to summarise a project.
 */

/** The whole loop in one sentence. */
export const LOOP_LINE =
  "Hint hears a question on your call and shows a cited line from your files on a second screen, or stays silent and says why.";

/** Where the Card will be, before the first question. */
export const CARD_EMPTY_LINE =
  "The line to say appears here, with the file and line it came from. If nothing you loaded states the answer, Hint stays silent and says why.";

/** How to put the Card on a second screen. Not shown in the overlay window, which is that screen. */
export const SECOND_SCREEN_LINE = "Press O, or open the Live window, to put this card on a second screen.";

/** On the Ask page, which is for trying a question out and is not the loop. */
export const ASK_PAGE_LINE =
  "Test search here. On a call, Live hears the question and shows a cited line on a second screen, or stays silent.";

/** With no Knowledge Space yet. */
export const NO_SPACES_LINE =
  "Create a Knowledge Space and add the docs, folders, or PDFs you want to cite. On a call, Hint shows a cited line from them on a second screen, or stays silent.";

/** The receipt, before any question. */
export const RECEIPT_EMPTY_LINE =
  "No questions yet. Each question in Live is listed here as answered from a cited statement, or silent.";

/** In the box where a question is typed. */
export const QUESTION_PLACEHOLDER = "Type a question from the call";
