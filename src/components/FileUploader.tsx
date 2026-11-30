'use client'

import { useState } from 'react'
import { useDropzone } from 'react-dropzone'
import { UploadCloud } from 'lucide-react'
import { editorUploadAccept, normalizeUploadType } from './editorUploads'

interface FileUploaderProps {
  onFilesSelect: (files: File[]) => void
}

export default function FileUploader({ onFilesSelect }: FileUploaderProps) {
  const [rejectedFiles, setRejectedFiles] = useState<string[]>([])
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: editorUploadAccept,
    onDrop: (files, rejections) => {
      setRejectedFiles(rejections.map(({ file }) => file.name))
      if (files.length && !rejections.length) onFilesSelect(files.map(normalizeUploadType))
    },
  })

  return (
    <>
      <div
        {...getRootProps({ role: 'button', 'aria-label': 'Choose PDFs or images' })}
        className={`border-2 border-dashed rounded-xl p-12 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
          isDragActive ? 'border-[#6384A3] bg-blue-50/50' : 'border-slate-300 hover:border-[#6384A3] hover:bg-slate-100/50'
        }`}
      >
        <input {...getInputProps({ 'aria-label': 'Upload PDFs or images' })} />
        <UploadCloud className={`w-12 h-12 mb-4 ${isDragActive ? 'text-[#6384A3]' : 'text-slate-400'}`} />
        <h3 className="text-lg font-bold text-slate-700 mb-1">
          {isDragActive ? 'Drop your files here' : 'Drag & drop PDFs or images'}
        </h3>
        <p className="text-xs text-slate-500">PDF, JPG, PNG, WebP, and SVG · Click to browse</p>
      </div>
      {rejectedFiles.length > 0 && (
        <p role="alert" className="mt-3 text-sm text-red-700 break-words">
          Choose supported files. Unsupported {rejectedFiles.length === 1 ? 'file' : 'files'} {rejectedFiles.join(', ')}.
        </p>
      )}
    </>
  )
}
