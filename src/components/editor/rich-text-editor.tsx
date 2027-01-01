"use client";

import { useEffect, useState } from "react";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Italic, Link2, List, ListOrdered, Quote, Underline, type LucideIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MERGE_FIELDS } from "@/lib/email/merge";
import { cn } from "@/lib/utils";

type RichTextEditorProps = {
  /** The form field that carries the HTML. */
  name?: string;
  defaultValue?: string;
  onChange?: (html: string) => void;
  label: string;
  placeholder?: string;
  /** Offers {{first_name}} and the rest. For templates, campaigns and sequences. */
  mergeFields?: boolean;
  minHeight?: number;
  /** Gives you the editor itself, to insert a template or a signature. */
  onReady?: (editor: Editor) => void;
};

/** Writes email. Its HTML is cleaned again on the server before it is sent (sanitizeOutgoing). */
export function RichTextEditor({
  name,
  defaultValue = "",
  onChange,
  label,
  placeholder = "Write your message…",
  mergeFields,
  minHeight = 180,
  onReady,
}: RichTextEditorProps) {
  const [html, setHtml] = useState(defaultValue);
  const editor = useEditor({
    // Rendered in the browser only: server HTML would not match.
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ link: false, heading: { levels: [2, 3] } }),
      Link.configure({ openOnClick: false, autolink: true, defaultProtocol: "https", protocols: ["http", "https", "mailto", "tel"] }),
      Placeholder.configure({ placeholder }),
    ],
    content: defaultValue,
    editorProps: {
      attributes: {
        "aria-label": label,
        role: "textbox",
        "aria-multiline": "true",
        class: "prose-mail px-3 py-2.5 outline-none",
        style: `min-height:${minHeight}px`,
      },
    },
    onUpdate: ({ editor: e }) => {
      const next = e.isEmpty ? "" : e.getHTML();
      setHtml(next);
      onChange?.(next);
    },
  });

  useEffect(() => {
    if (editor) onReady?.(editor);
    // Once, when it is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  return (
    <div className="rounded-lg border border-line-2 bg-surface focus-within:border-link focus-within:ring-3 focus-within:ring-petal-soft">
      {name ? <input type="hidden" name={name} value={html} /> : null}
      <Toolbar editor={editor} mergeFields={mergeFields} />
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor, mergeFields }: { editor: Editor | null; mergeFields?: boolean }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive("bold"),
      italic: e?.isActive("italic"),
      underline: e?.isActive("underline"),
      bulletList: e?.isActive("bulletList"),
      orderedList: e?.isActive("orderedList"),
      blockquote: e?.isActive("blockquote"),
      link: e?.isActive("link"),
    }),
  });
  const [linking, setLinking] = useState(false);
  const run = (command: (e: Editor) => void) => () => editor && command(editor);

  function saveLink(value: string) {
    const url = value.trim();
    if (!url) editor?.chain().focus().extendMarkRange("link").unsetLink().run();
    else {
      const href = /^(https?:|mailto:|tel:)/i.test(url) ? url : `https://${url}`;
      const chain = editor?.chain().focus().extendMarkRange("link");
      if (editor?.state.selection.empty && !active?.link) {
        chain?.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href } }] }).run();
      } else chain?.setLink({ href }).run();
    }
    setLinking(false);
  }

  return (
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 border-b border-line px-1.5 py-1">
      <Tool icon={Bold} label="Bold" on={active?.bold} onClick={run((e) => e.chain().focus().toggleBold().run())} />
      <Tool icon={Italic} label="Italic" on={active?.italic} onClick={run((e) => e.chain().focus().toggleItalic().run())} />
      <Tool icon={Underline} label="Underline" on={active?.underline} onClick={run((e) => e.chain().focus().toggleUnderline().run())} />
      <Tool icon={Link2} label="Link" on={active?.link} onClick={() => setLinking(!linking)} />
      <span aria-hidden className="mx-1 h-4 w-px bg-line" />
      <Tool icon={List} label="Bullet list" on={active?.bulletList} onClick={run((e) => e.chain().focus().toggleBulletList().run())} />
      <Tool icon={ListOrdered} label="Numbered list" on={active?.orderedList} onClick={run((e) => e.chain().focus().toggleOrderedList().run())} />
      <Tool icon={Quote} label="Quote" on={active?.blockquote} onClick={run((e) => e.chain().focus().toggleBlockquote().run())} />
      {mergeFields ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" className="btn btn-ghost btn-sm ml-auto" />}>
            Insert field
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {MERGE_FIELDS.map((f) => (
              <DropdownMenuItem
                key={f.key}
                onClick={run((e) =>
                  e.chain().focus().insertContent(f.key === "first_name" ? "{{first_name|there}}" : `{{${f.key}}}`).run(),
                )}
              >
                {f.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {linking ? (
        <div className="flex w-full items-center gap-1.5 pt-1">
          <input
            autoFocus
            className="input"
            aria-label="Web address"
            placeholder="www.example.com, or leave empty to remove the link"
            defaultValue={editor?.getAttributes("link").href ?? ""}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                saveLink(e.currentTarget.value);
              }
              if (e.key === "Escape") setLinking(false);
            }}
            onBlur={(e) => linking && saveLink(e.currentTarget.value)}
          />
        </div>
      ) : null}
    </div>
  );
}

function Tool({ icon: Icon, label, on, onClick }: { icon: LucideIcon; label: string; on?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={Boolean(on)}
      // Keep the cursor where it is in the text.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("btn btn-ghost btn-icon btn-sm", on && "bg-petal-soft text-ink")}
    >
      <Icon size={15} />
    </button>
  );
}
