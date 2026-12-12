import express from "express";

const test_data = [
    { id: 1, name: "John Doe", email: "john.doe@example.com" },
    { id: 2, name: "Jane Smith", email: "lskdfjlkjdsf@gmail.com" },
  ];

const expressApp = express();

expressApp.get("/ping", (req, res) => {
  res.send("pong");
});

expressApp.get("/users", (req, res) => {
  res.json(test_data);
});

expressApp.listen(3000, () => {
  console.log("Server is running on port 3000");
});
