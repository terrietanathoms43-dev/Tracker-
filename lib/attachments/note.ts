/** "(1 image)" / "(3 images)": where comments are shown as text (notices, the audit excerpt, a task made from one). */
export const imagesNote = (count: number) => (count === 0 ? "" : `(${count} ${count === 1 ? "image" : "images"})`);
