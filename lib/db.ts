import mongoose from 'mongoose'

const MONGODB_URI = process.env.DATABASE_URL

interface MongooseCache {
  conn: typeof mongoose | null
  promise: Promise<typeof mongoose> | null
}

const cached: MongooseCache = (global as any).mongoose || { conn: null, promise: null }

export async function connectDB() {
  if (cached.conn) {
    return cached.conn
  }

  if (!MONGODB_URI) {
    throw new Error('Please define the DATABASE_URL environment variable')
  }

  if (!cached.promise) {
    cached.promise = mongoose.connect(MONGODB_URI).then((mongoose) => {
      return mongoose
    })
  }

  cached.conn = await cached.promise
  return cached.conn
}

if (process.env.NODE_ENV !== 'production') {
  ;(global as any).mongoose = cached
}
