import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eye,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
  Redo2,
  Underline,
  Undo2,
} from 'lucide-react';
import {
  extractPlainTextFromHtml,
  sanitizeSouvenirHtml,
  validateAndCompressImage,
} from '../../utils/souvenirMedia';
import { DEFAULT_SOUVENIR_MEDIA_POLICY, SouvenirMediaPolicy } from '../../types/souvenir';

interface SouvenirRichEditorProps {
  value: string;
  onChange: (html: string, plainText: string) => void;
  language: 'bn' | 'en';
  placeholder?: string;
  minHeight?: number;
  mediaPolicy?: SouvenirMediaPolicy;
  onInlineImageInsert?: (file: File) => Promise<string | null>;
}

export const SouvenirRichEditor: React.FC<SouvenirRichEditorProps> = ({
  value,
  onChange,
  language,
  placeholder,
  minHeight = 220,
  mediaPolicy = DEFAULT_SOUVENIR_MEDIA_POLICY,
  onInlineImageInsert,
}) => {
  const isBn = language === 'bn';
  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const lastCommittedRef = useRef<string>(value || '');
  const [busyImage, setBusyImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  useEffect(() => {
    const el = editorRef.current;
    if (!el || previewMode) return;
    const clean = sanitizeSouvenirHtml(value || '');
    if (el.innerHTML !== clean && clean !== lastCommittedRef.current) {
      el.innerHTML = clean;
      lastCommittedRef.current = clean;
    } else if (!el.innerHTML && clean) {
      el.innerHTML = clean;
      lastCommittedRef.current = clean;
    }
  }, [value, previewMode]);

  const commitCurrentHtml = (nextRaw?: string) => {
    const raw = nextRaw ?? editorRef.current?.innerHTML ?? '';
    const sanitized = sanitizeSouvenirHtml(raw);
    if (sanitized !== lastCommittedRef.current) {
      setUndoStack((prev) => [...prev.slice(-24), lastCommittedRef.current]);
      setRedoStack([]);
      lastCommittedRef.current = sanitized;
      onChange(sanitized, extractPlainTextFromHtml(sanitized));
    }
  };

  const applyCommand = (command: string, commandVal?: string) => {
    if (previewMode) setPreviewMode(false);
    editorRef.current?.focus();
    try {
      document.execCommand(command, false, commandVal);
    } catch {
      // ignore unsupported command
    }
    commitCurrentHtml();
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, lastCommittedRef.current]);
    lastCommittedRef.current = prev;
    if (editorRef.current) editorRef.current.innerHTML = prev;
    onChange(prev, extractPlainTextFromHtml(prev));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, lastCommittedRef.current]);
    lastCommittedRef.current = next;
    if (editorRef.current) editorRef.current.innerHTML = next;
    onChange(next, extractPlainTextFromHtml(next));
  };

  const handleInlineImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImageError(null);
    setBusyImage(true);
    try {
      let srcUrl: string | null = null;
      if (onInlineImageInsert) {
        srcUrl = await onInlineImageInsert(file);
      } else {
        const compressed = await validateAndCompressImage(file, mediaPolicy);
        srcUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read compressed image'));
          reader.readAsDataURL(compressed.primaryBlob);
        });
      }
      if (srcUrl) {
        applyCommand('insertImage', srcUrl);
      }
    } catch (err: any) {
      setImageError(err?.message || (isBn ? 'ছবি যোগ করা যায়নি।' : 'Could not insert image.'));
    } finally {
      setBusyImage(false);
    }
  };

  const wordCount = extractPlainTextFromHtml(value).split(/\s+/).filter(Boolean).length;
  const charCount = extractPlainTextFromHtml(value).length;

  return (
    <div className="border border-amber-900/25 rounded-xl bg-white overflow-hidden shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-2 bg-amber-50/80 border-b border-amber-900/15">
        <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label={isBn ? 'লেখা সাজানোর টুল' : 'Formatting tools'}>
          <button
            type="button"
            onClick={() => applyCommand('bold')}
            title={isBn ? 'গাঢ় (Bold)' : 'Bold'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <Bold className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyCommand('italic')}
            title={isBn ? 'বাঁকা (Italic)' : 'Italic'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <Italic className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyCommand('underline')}
            title={isBn ? 'নিচে দাগ (Underline)' : 'Underline'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <Underline className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-amber-900/20 mx-0.5" />

          <button
            type="button"
            onClick={() => applyCommand('formatBlock', '<h2>')}
            title={isBn ? 'বড় শিরোনাম (H2)' : 'Heading 2'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <Heading2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyCommand('formatBlock', '<h3>')}
            title={isBn ? 'উপ-শিরোনাম (H3)' : 'Heading 3'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <Heading3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyCommand('formatBlock', '<p>')}
            title={isBn ? 'সাধারণ অনুচ্ছেদ (Paragraph)' : 'Paragraph'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <Pilcrow className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-amber-900/20 mx-0.5" />

          <button
            type="button"
            onClick={() => applyCommand('justifyLeft')}
            title={isBn ? 'বাম দিক থেকে' : 'Align Left'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <AlignLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyCommand('justifyCenter')}
            title={isBn ? 'মাঝখানে' : 'Align Center'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <AlignCenter className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyCommand('justifyRight')}
            title={isBn ? 'ডান দিক থেকে' : 'Align Right'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <AlignRight className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-amber-900/20 mx-0.5" />

          <button
            type="button"
            onClick={() => applyCommand('insertUnorderedList')}
            title={isBn ? 'বুলেট তালিকা' : 'Bullet List'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <List className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyCommand('insertOrderedList')}
            title={isBn ? 'নম্বর তালিকা' : 'Numbered List'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800"
          >
            <ListOrdered className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-amber-900/20 mx-0.5" />

          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            disabled={busyImage}
            title={isBn ? 'লেখার মাঝে ছবি যোগ করুন' : 'Insert image inside text'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-amber-200/60 text-xs font-semibold text-amber-950 disabled:opacity-50"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>{busyImage ? (isBn ? 'প্রস্তুত হচ্ছে...' : 'Processing...') : isBn ? 'ছবি' : 'Image'}</span>
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleInlineImageFile}
            className="hidden"
          />

          <span className="w-px h-5 bg-amber-900/20 mx-0.5" />

          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title={isBn ? 'পূর্বাবস্থায় ফিরুন (Undo)' : 'Undo'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800 disabled:opacity-35"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title={isBn ? 'আগের ধাপে যান (Redo)' : 'Redo'}
            className="p-1.5 rounded-lg hover:bg-amber-200/60 text-slate-800 disabled:opacity-35"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setPreviewMode((p) => !p)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
            previewMode
              ? 'bg-amber-800 text-amber-50 border-amber-800'
              : 'bg-white text-amber-900 border-amber-900/25 hover:bg-amber-100/70'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          {previewMode ? (isBn ? 'সম্পাদনায় ফিরুন' : 'Back to Edit') : isBn ? 'প্রিভিউ দেখুন' : 'Preview'}
        </button>
      </div>

      {imageError && (
        <div className="px-3 py-1.5 bg-red-50 text-red-700 text-xs font-medium border-b border-red-200">
          {imageError}
        </div>
      )}

      {previewMode ? (
        <div
          className="p-4 prose prose-sm max-w-none bg-[#fdf8ed] text-slate-900 leading-relaxed"
          style={{ minHeight }}
          dangerouslySetInnerHTML={{ __html: sanitizeSouvenirHtml(value || '') || `<p class="text-slate-400">${placeholder || ''}</p>` }}
        />
      ) : (
        <div className="relative">
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={() => commitCurrentHtml()}
            onBlur={() => commitCurrentHtml()}
            className="p-4 outline-none text-sm sm:text-base text-slate-900 leading-relaxed [&_h2]:text-xl [&_h2]:font-bold [&_h2]:my-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:my-1.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_img]:max-w-full [&_img]:rounded-lg [&_img]:my-2"
            style={{ minHeight }}
            aria-label={isBn ? 'স্মরণিকার মূল লেখা' : 'Souvenir written content'}
          />
          {!extractPlainTextFromHtml(value) && (
            <div className="pointer-events-none absolute top-4 left-4 text-sm text-slate-400 select-none">
              {placeholder}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500">
        <span>{isBn ? 'বাংলা ইউনিকোড ও ফরম্যাটিং সমর্থিত' : 'Bangla Unicode & rich formatting supported'}</span>
        <span>
          {isBn
            ? `${wordCount} শব্দ • ${charCount} অক্ষর`
            : `${wordCount} words • ${charCount} characters`}
        </span>
      </div>
    </div>
  );
};
