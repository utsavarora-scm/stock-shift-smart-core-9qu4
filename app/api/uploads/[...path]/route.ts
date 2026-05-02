import { NextRequest, NextResponse } from 'next/server'
import { readFile } from 'fs/promises'
import path from 'path'

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads'

export async function GET(request: NextRequest, { params }: { params: { path: string[] } }) {
  try {
    const filePath = path.join(UPLOAD_DIR, ...params.path)
    const resolvedPath = path.resolve(filePath)
    const resolvedUploadDir = path.resolve(UPLOAD_DIR)

    // Security: prevent directory traversal
    if (!resolvedPath.startsWith(resolvedUploadDir)) {
      return NextResponse.json({ success: false, error: 'Invalid path' }, { status: 403 })
    }

    const fileBuffer = await readFile(resolvedPath)
    const ext = path.extname(resolvedPath).toLowerCase()

    const contentTypeMap: Record<string, string> = {
      '.csv': 'text/csv',
      '.json': 'application/json',
      '.txt': 'text/plain',
      '.pdf': 'application/pdf',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }

    const contentType = contentTypeMap[ext] || 'application/octet-stream'

    return new NextResponse(fileBuffer, {
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="${path.basename(resolvedPath)}"`,
      },
    })
  } catch (error: any) {
    if (error.code === 'ENOENT') {
      return NextResponse.json({ success: false, error: 'File not found' }, { status: 404 })
    }
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}
