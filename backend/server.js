const express = require('express');
const fs = require('fs');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = 5000;

// Middleware
app.use(cors()); // Allows your HTML files to talk to this server
app.use(express.json()); // Allows the server to read JSON data sent from the frontend

// Path to your JSON "Database"
const DB_PATH = path.join(__dirname, 'data', 'db.json');

// --- HELPER FUNCTIONS ---

// Read data from JSON file
const readDB = () => {
    const rawData = fs.readFileSync(DB_PATH);
    return JSON.parse(rawData);
};
// Add this to server.js
app.get('/', (req, res) => {
    res.send("🏦 Bank Server is online and waiting for requests!");
});

// Write data to JSON file
const writeDB = (data) => {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
};

// --- API ROUTES ---

// 1. LOGIN ROUTE
app.post('/api/login', (req, res) => {
    const { email, password } = req.body;
    const db = readDB();
    const user = db.users.find(u => u.email === email);

    if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
    }

    const now = Date.now();

    // 1. Check if user is currently locked
    if (user.isLocked) {
        if (now < user.lockUntil) {
            const minutesLeft = Math.ceil((user.lockUntil - now) / 60000);
            return res.status(403).json({ 
                success: false, 
                message: `Account locked. Try again in ${minutesLeft} minutes.` 
            });
        } else {
            // Cooldown finished - unlock the account
            user.isLocked = false;
            user.failedAttempts = 0;
            user.lockUntil = null;
            writeDB(db);
        }
    }
    // Instead of just user.isLocked, use this:
const isLocked = user.isLocked || false; 

// Instead of user.failedAttempts, use this:
const attempts = user.failedAttempts || 0;

    // 2. Check Password
    if (user.pass === password) {
        // SUCCESS: Reset failures
        user.failedAttempts = 0;
        user.isLocked = false;
        user.lockUntil = null;
        writeDB(db);

        res.json({ success: true, user });
    } else {
        // FAILURE: Increment attempts
        user.failedAttempts = (user.failedAttempts || 0) + 1;

        if (user.failedAttempts >= 3) {
            user.isLocked = true;
            user.lockUntil = now + (5 * 60 * 1000); // 5 minutes in milliseconds
            writeDB(db);
            return res.status(403).json({ 
                success: false, 
                message: "Too many failed attempts. Account deactivated for 5 minutes." 
            });
        }

        writeDB(db);
        res.status(401).json({ 
            success: false, 
            message: `Invalid password. ${3 - user.failedAttempts} attempts remaining.` 
        });
    }
});

// 2. GET ALL USERS (For Admin Dashboard)
app.get('/api/users', (req, res) => {
    const db = readDB();
    // Filter out the admin themselves so they only see customers
    const customers = db.users.filter(u => u.role === 'user');
    res.json(customers);
});

// 3. ADD NEW CUSTOMER (Admin Action)
app.post('/api/users/add', (req, res) => {
    const db = readDB();
    const newUser = {
        id: Date.now().toString(),
        ...req.body, // name, email, pass, acc
        role: 'user',
        bal: 0
    };

    db.users.push(newUser);
    writeDB(db);
    res.status(201).json({ success: true, message: "Customer added successfully!" });
});

// 4. GET SINGLE USER DATA (For Dashboard)
app.get('/api/users/:id', (req, res) => {
    const db = readDB();
    const user = db.users.find(u => u.id === req.params.id);
    if (user) {
        res.json(user);
    } else {
        res.status(404).json({ message: "User not found" });
    }
});
// 5. TRANSFER MONEY ROUTE
app.post('/api/transfer', (req, res) => {
    const { senderId, receiverAcc, amount } = req.body;
    const db = readDB();

    const sender = db.users.find(u => u.id === senderId);
    const receiver = db.users.find(u => u.acc.toString() === receiverAcc.toString());
    const transferAmount = parseFloat(amount);

    // --- BASIC VALIDATION ---
    if (!receiver) return res.status(404).json({ success: false, message: "Receiver not found" });
    if (sender.bal < transferAmount) return res.status(400).json({ success: false, message: "Insufficient funds" });

    // --- 🚨 FRAUD DETECTION MODULE 🚨 ---
    let fraudStatus = "VERIFIED";
    let fraudReason = null;

    // Rule 1: High Value Transaction
    if (transferAmount > 5000) {
        fraudStatus = "FLAGGED";
        fraudReason = "High Value Transfer (>5000)";
    }

    // Rule 2: Unusual Volume (Sending > 90% of total wealth)
    if (transferAmount > (sender.bal * 0.9)) {
        fraudStatus = "FLAGGED";
        fraudReason = "Account Depletion Pattern";
    }

    // Rule 3: Rapid Transaction (Check last transaction time)
    const userTxns = db.transactions.filter(t => t.senderName === sender.name);
    if (userTxns.length > 0) {
        const lastTxn = userTxns[userTxns.length - 1];
        const timeDiff = Date.now() - new Date(lastTxn.timestamp).getTime();
        
        if (timeDiff < 30000) { // Less than 30 seconds
            return res.status(429).json({ success: false, message: "Fraud Alert: Too many requests. Please wait." });
        }
    }

    // --- EXECUTE & RECORD ---
    sender.bal -= transferAmount;
    receiver.bal += transferAmount;

    const transaction = {
        id: "TXN" + Date.now(),
        timestamp: new Date().toISOString(), // Standard format for time math
        date: new Date().toLocaleString(),
        senderName: sender.name,
        receiverName: receiver.name,
        amount: transferAmount,
        status: fraudStatus,
        reason: fraudReason
    };

    db.transactions.push(transaction);
    writeDB(db);

    res.json({ 
        success: true, 
        message: fraudStatus === "FLAGGED" ? "Transfer processed but flagged for review." : "Transfer successful!", 
        newBalance: sender.bal 
    });
});
// 7. REGISTER NEW USER
app.post('/api/register', (req, res) => {
    const { name, email, password } = req.body;
    const db = readDB();

    // Check if email already exists (Security/Functional Test)
    if (db.users.find(u => u.email === email)) {
        return res.status(400).json({ success: false, message: "Email already registered" });
    }

    // Generate a new User Object
    const newUser = {
    id: Date.now().toString(),
    name: name,
    email: email,
    pass: password,
    role: "user",
    acc: Math.floor(10000 + Math.random() * 90000).toString(),
    bal: 500,
    // Add these default security fields:
    failedAttempts: 0,
    isLocked: false,
    lockUntil: null
};

    db.users.push(newUser);
    writeDB(db);

    res.status(201).json({ success: true, message: "Account created!", user: newUser });
});
app.get('/api/reports', (req, res) => {
    const db = readDB(); // Reads your db.json file
    // Check if db.transactions exists, otherwise send empty array
    res.json(db.transactions || []); 
});

// 8. ADMIN VERIFY TRANSACTION
app.post('/api/verify-transaction', (req, res) => {
    const { transactionId } = req.body;
    const db = readDB();

    const transaction = db.transactions.find(t => t.id === transactionId);

    if (transaction) {
        transaction.status = "VERIFIED"; // Change from FLAGGED to VERIFIED
        transaction.reason = "Approved by Admin"; // Clear the fraud warning
        writeDB(db);
        return res.json({ success: true, message: "Transaction verified successfully!" });
    }

    res.status(404).json({ success: false, message: "Transaction not found" });
});
// One-time database "clean up" to add security fields to old users
const fixDatabase = () => {
    const db = readDB();
    let updated = false;

    db.users.forEach(user => {
        if (user.failedAttempts === undefined) {
            user.failedAttempts = 0;
            user.isLocked = false;
            user.lockUntil = null;
            updated = true;
        }
    });

    if (updated) {
        writeDB(db);
        console.log("✅ Database migrated: Security fields added to all users.");
    }
};

fixDatabase(); // Runs every time you start the server

let tempVerificationStore = {}; // Temporary storage for OTPs

// ROUTE 1: Start Registration (Generate Code)
app.post('/api/request-otp', (req, res) => {
    const { email } = req.body;
    const otp = Math.floor(100000 + Math.random() * 900000).toString(); // 6 digit code
    
    // Save the OTP linked to the email for 5 minutes
    tempVerificationStore[email] = {
        otp: otp,
        expires: Date.now() + 5 * 60 * 1000 
    };

    console.log(`📩 [EMAIL SIMULATOR] To: ${email} | Your Code is: ${otp}`);
    
    res.json({ success: true, message: "OTP sent to your email!" });
});

// ROUTE 2: Complete Registration (Verify Code)
app.post('/api/verify-and-register', (req, res) => {
    const { name, email, password, otp } = req.body;
    const record = tempVerificationStore[email];

    if (!record || record.otp !== otp || Date.now() > record.expires) {
        return res.status(400).json({ success: false, message: "Invalid or expired OTP" });
    }

    // OTP is correct! Now save to db.json
    const db = readDB();
    const newUser = {
        id: Date.now().toString(),
        name,
        email,
        pass: password,
        role: "user",
        acc: Math.floor(10000 + Math.random() * 90000).toString(),
        bal: 500,
        failedAttempts: 0,
        isLocked: false
    };

    db.users.push(newUser);
    writeDB(db);
    
    delete tempVerificationStore[email]; // Clear the used OTP
    res.json({ success: true, message: "Account created successfully!" });
});

// Start the server
app.listen(PORT, () => {
    console.log(`\n🏦 Bank Backend is Running!`);
    console.log(`🔗 URL: http://localhost:${PORT}`);
    console.log(`📁 Database: ${DB_PATH}\n`);
});