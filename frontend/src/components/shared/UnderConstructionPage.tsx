import UnderConstructionLinks from "./Client-Server/UnderConstructionLinks";

const UnderConstructionPage = () => {
  return (
    <div className="flex flex-col min-h-screen min-w-0 flex-1 items-center justify-center overflow-hidden bg-background">
      <div className="flex min-w-0 max-w-full flex-col items-center justify-center text-primary">
        <h1 className="text-[clamp(3rem,18vw,12rem)] uppercase leading-2">
          Under
        </h1>
        <h1 className="text-[clamp(2rem,12vw,8rem)]">Construction</h1>
      </div>
      <UnderConstructionLinks />
    </div>
  );
};

export default UnderConstructionPage;
