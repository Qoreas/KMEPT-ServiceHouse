export const App = () => {
  const test_data = [
    { id: 1, name: "John Doe", email: "john.doe@example.com" },
    { id: 2, name: "Jane Smith", email: "lskdfjlkjdsf@gmail.com" },
  ];

  return (
    <div>
      <h1>ServiceHouse</h1>
      {test_data.map((user) => {
        return (
          <div key={user.id}>
            <h3>{user.name}</h3>
            <p>{user.email}</p>
          </div>
        );
      })}
    </div>
  );
};
