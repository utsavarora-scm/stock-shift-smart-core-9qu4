import { NextRequest, NextResponse } from 'next/server'
import { writeFile } from 'fs/promises'
import { existsSync, mkdirSync } from 'fs'
import path from 'path'

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads'

export async function POST(request: NextRequest) {
  try {
    if (!existsSync(UPLOAD_DIR)) {
      mkdirSync(UPLOAD_DIR, { recursive: true })
    }

    const formData = await request.formData()
    const files = formData.getAll('files')

    if (files.length === 0) {
      return NextResponse.json(
        {
          success: false,
          asset_ids: [],
          file_paths: [],
          files: [],
          total_files: 0,
          successful_uploads: 0,
          failed_uploads: 0,
          message: 'No files provided',
          timestamp: new Date().toISOString(),
          error: 'No files provided',
        },
        { status: 400 }
      )
    }

    const uploadedFiles: { file_name: string; file_path: string; success: boolean; error?: string }[] = []
    const filePaths: string[] = []

    for (const file of files) {
      if (!(file instanceof File)) continue

      try {
        const timestamp = Date.now()
        const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_')
        const filename = `${timestamp}-${safeName}`
        const filepath = path.join(UPLOAD_DIR, filename)

        const bytes = await file.arrayBuffer()
        await writeFile(filepath, Buffer.from(bytes))

        const publicPath = `/uploads/${filename}`
        uploadedFiles.push({ file_name: file.name, file_path: publicPath, success: true })
        filePaths.push(publicPath)
      } catch (err: any) {
        uploadedFiles.push({
          file_name: file instanceof File ? file.name : 'unknown',
          file_path: '',
          success: false,
          error: err.message,
        })
      }
    }

    const successful = uploadedFiles.filter((f) => f.success).length

    return NextResponse.json({
      success: true,
      asset_ids: filePaths,
      file_paths: filePaths,
      files: uploadedFiles,
      total_files: files.length,
      successful_uploads: successful,
      failed_uploads: files.length - successful,
      message: `Successfully uploaded ${successful} file(s)`,
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        asset_ids: [],
        file_paths: [],
        files: [],
        total_files: 0,
        successful_uploads: 0,
        failed_uploads: 0,
        message: 'Server error during upload',
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
