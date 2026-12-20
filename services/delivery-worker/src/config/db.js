
const mongoose = require("mongoose");

const connectDB = async () => {
    if (!process.env.MONGO_URI) {
        throw new Error("MONGO_URI is not configured");
    }

    await mongoose.connect(process.env.MONGO_URI);

    console.log(
        `Delivery Worker connected to MongoDB (db: ${mongoose.connection.name})`
    );
};

module.exports = connectDB;
