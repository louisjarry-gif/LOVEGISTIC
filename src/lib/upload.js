import { supabase } from './supabase'

// Réduit une image (photos de téléphone) avant envoi et la recadre au centre
// en paysage 4:3 ou portrait 3:4 (square = carré, pour les photos de profil)
async function shrink(file, max = 1600, square = false) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bmp = await createImageBitmap(file)
    const portrait = bmp.height > bmp.width
    const ratio = square ? 1 : portrait ? 3 / 4 : 4 / 3 // largeur / hauteur
    let sw = bmp.width, sh = bmp.height
    if (sw / sh > ratio) sw = Math.round(sh * ratio); else sh = Math.round(sw / ratio)
    const sx = Math.round((bmp.width - sw) / 2), sy = Math.round((bmp.height - sh) / 2)
    const scale = Math.min(1, max / Math.max(sw, sh))
    const c = document.createElement('canvas')
    c.width = Math.round(sw * scale); c.height = Math.round(sh * scale)
    c.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height)
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.82))
  } catch { return file }
}

export async function uploadPhoto(file, folder, { square = false, max = 1600 } = {}) {
  const blob = await shrink(file, max, square)
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
  const { error } = await supabase.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return supabase.storage.from('photos').getPublicUrl(path).data.publicUrl
}

// Envoi d'une image déjà prête (ex. : signature dessinée)
export async function uploadBlob(blob, folder, ext = 'png') {
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabase.storage.from('photos').upload(path, blob, { contentType: ext === 'png' ? 'image/png' : 'image/jpeg' })
  if (error) throw error
  return supabase.storage.from('photos').getPublicUrl(path).data.publicUrl
}

// Envoi d'un document (PDF ou autre) en gardant son extension ; renvoie { url, name }
export async function uploadFile(file, folder) {
  const ext = (file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1] || 'bin').toLowerCase()
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabase.storage.from('photos').upload(path, file, { contentType: file.type || 'application/octet-stream' })
  if (error) throw error
  return { url: supabase.storage.from('photos').getPublicUrl(path).data.publicUrl, name: file.name }
}
