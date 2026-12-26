/* Data helpers for articles, resources, categories and uploads */
import DOMPurify from 'dompurify';
import { supabase } from './supabase.js';
import { slugify } from './format.js';

export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const ARTICLE_LIST_FIELDS =
  'id, slug, title, excerpt, cover_image_url, status, decline_reason, pending_revision, published_at, created_at, updated_at, view_count, tags, category_id, author_id, categories(name, slug)';

export const REVISION_FIELDS = ['title', 'excerpt', 'cover_image_url', 'content', 'category_id', 'tags'];

export function sanitizeHtml(html) {
  return DOMPurify.sanitize(html || '', { ADD_ATTR: ['target', 'rel'] });
}

export function randomId(len = 6) {
  return Math.random().toString(36).slice(2, 2 + len);
}

export function makeSlug(title) {
  return `${slugify(title)}-${randomId(4)}`;
}

export function parseTags(text) {
  return Array.from(new Set(
    String(text || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).map((t) => t.slice(0, 30))
  )).slice(0, 8);
}

let categoriesPromise = null;
export function loadCategories({ fresh = false } = {}) {
  if (fresh || !categoriesPromise) {
    categoriesPromise = supabase.from('categories').select('id, name, slug').order('name')
      .then(({ data }) => data || []);
  }
  return categoriesPromise;
}

async function currentUserId() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id;
}

function extOf(file, fallback) {
  const m = /\.([a-z0-9]+)$/i.exec(file.name || '');
  return (m ? m[1] : fallback).toLowerCase();
}

/** Upload an image to a public bucket and return its public URL. */
export async function uploadImage(file, bucket = 'article-images') {
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new Error('Please choose a PNG, JPG, WEBP or GIF image.');
  const limit = bucket === 'avatars' ? 2 * 1024 * 1024 : MAX_IMAGE_BYTES;
  if (file.size > limit) throw new Error(`Image is too large (max ${limit / 1024 / 1024} MB).`);
  const uid = await currentUserId();
  const path = `${uid}/${Date.now()}-${randomId()}.${extOf(file, 'jpg')}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type });
  if (error) throw error;
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/** Upload a PDF to the private resources bucket; returns the storage path. */
export async function uploadPdf(file, title) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) throw new Error('Only PDF files can be uploaded.');
  if (file.size > MAX_PDF_BYTES) throw new Error('The PDF is too large (max 20 MB).');
  const uid = await currentUserId();
  const path = `${uid}/${Date.now()}-${slugify(title).slice(0, 50)}.pdf`;
  const { error } = await supabase.storage.from('resources').upload(path, file, { contentType: 'application/pdf' });
  if (error) throw error;
  return path;
}

/** Log a download and start it via a short-lived signed URL. */
export async function downloadResource(resource) {
  const { data: path, error } = await supabase.rpc('log_resource_download', { p_id: resource.id });
  if (error) throw error;
  const { data, error: urlError } = await supabase.storage
    .from('resources')
    .createSignedUrl(path, 60, { download: `${slugify(resource.title)}.pdf` });
  if (urlError) throw urlError;
  window.location.href = data.signedUrl;
}

/** Signed URL for previewing any resource the user may read (admin/owner). */
export async function previewResourceUrl(path) {
  const { data, error } = await supabase.storage.from('resources').createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}

export function formatBytes(n) {
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
