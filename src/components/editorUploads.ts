export const imageUploadAccept = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/svg+xml': ['.svg'],
};

export const editorUploadAccept = {
  'application/pdf': ['.pdf'],
  ...imageUploadAccept,
};

const uploadTypes = Object.entries(editorUploadAccept);
export const editorUploadAcceptAttribute = uploadTypes.flatMap(([type, extensions]) => [type, ...extensions]).join(',');

export const isPdfUpload = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

export function normalizeUploadType(file: File): File {
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  const type = isPdfUpload(file) ? 'application/pdf' : uploadTypes.find(([mime, extensions]) =>
    mime === file.type || extensions.includes(extension))?.[0];
  // file-selector can add a guessed type to File without changing its underlying Blob.
  if (!type || (type === file.type && !Object.hasOwn(file, 'type'))) return file;
  return new File([file], file.name, { type, lastModified: file.lastModified });
}
